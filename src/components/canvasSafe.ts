/**
 * ===== canvas 绘制安全工具 =====
 *
 * 背景：WebView2 / Chromium 在「连续创建大画布 + 内存吃紧」时会出现
 * GPU 上下文丢失或被丢弃解码数据的情况，此时 drawImage 不报错但画不上内容，
 * canvas.toBlob 照样出图 —— 用户侧表现为「处理成功、成品/导出却是纯黑图」，
 * 偶尔还伴随预览白屏闪一下方块。
 *
 * 这里把所有走 canvas 的地方（水印合成、缩略图/预览大图生成）统一收敛到同一套：
 * 1. 解码结果用 ImageBitmap 持有（显式持有已解码像素，不像 <img> 会被丢弃数据）；
 * 2. 画完立即校验画布是否真的有内容；
 * 3. 空白则重建画布 + 重新解码重试一次，仍失败就明确报错/返回失败，绝不静默出黑图。
 */

/** 可绘制的图片源：<img>（兜底）或 ImageBitmap（优先） */
export type CanvasSource = HTMLImageElement | ImageBitmap;

/** 解码像素缓存（按 URL）：FIFO 限量淘汰，避免长期运行内存膨胀 */
const decodedCache = new Map<string, ImageBitmap>();
const decodedOrder: string[] = [];
const DECODED_CACHE_MAX = 3;

export function sourceSize(s: CanvasSource): { w: number; h: number } {
  return s instanceof HTMLImageElement
    ? { w: s.naturalWidth, h: s.naturalHeight }
    : { w: s.width, h: s.height };
}

/** 丢弃某 URL 的解码缓存（重试前强制重新解码） */
export function dropDecoded(url: string) {
  const bmp = decodedCache.get(url);
  if (bmp) {
    try {
      bmp.close();
    } catch {
      /* 忽略 */
    }
    decodedCache.delete(url);
  }
  const i = decodedOrder.indexOf(url);
  if (i >= 0) decodedOrder.splice(i, 1);
}

/**
 * 解码图片用于 canvas 绘制。
 * 优先返回 ImageBitmap（显式持有已解码像素），不支持时退回 <img>。
 * 方向语义与 <img> 渲染一致（EXIF 自动纠正），保证预览与成品不会一个横一个竖。
 */
export async function loadDecoded(url: string): Promise<CanvasSource> {
  const hit = decodedCache.get(url);
  if (hit) return hit;

  const img = new Image();
  img.decoding = "async";
  const loaded = new Promise<HTMLImageElement>((resolve, reject) => {
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片加载失败"));
  });
  img.src = url;
  await loaded;

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(img);
      decodedCache.set(url, bitmap);
      decodedOrder.push(url);
      if (decodedOrder.length > DECODED_CACHE_MAX) {
        const oldest = decodedOrder.shift();
        if (oldest) {
          decodedCache.get(oldest)?.close();
          decodedCache.delete(oldest);
        }
      }
      return bitmap;
    } catch {
      // 退回 <img>
    }
  }
  return img;
}

/** 画布上下文是否已丢失（GPU 掉上下文时绘制会静默失效） */
export function isContextLost(ctx: CanvasRenderingContext2D): boolean {
  const probe = ctx as CanvasRenderingContext2D & {
    isContextLost?: () => boolean;
  };
  try {
    return probe.isContextLost?.() === true;
  } catch {
    return false;
  }
}

/** 采样若干像素，判断画布上是否真的画上了内容 */
export function sampledHasContent(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): boolean {
  const fs = [0.5, 0.28, 0.72, 0.12, 0.88];
  for (const fx of fs) {
    for (const fy of fs) {
      const x = Math.min(w - 1, Math.max(0, Math.floor(w * fx)));
      const y = Math.min(h - 1, Math.max(0, Math.floor(h * fy)));
      try {
        const d = ctx.getImageData(x, y, 1, 1).data;
        if (d[3] > 8 && (d[0] > 8 || d[1] > 8 || d[2] > 8)) return true;
      } catch {
        return true; // 读不到像素时不误判为空白
      }
    }
  }
  return false;
}

/** 把源图缩到 16×16 看是否有内容：用于区分「画布没画上」与「照片本身就是黑的」 */
export function sourceHasContent(src: CanvasSource): boolean {
  try {
    const c = document.createElement("canvas");
    c.width = 16;
    c.height = 16;
    const ctx = c.getContext("2d");
    if (!ctx) return true;
    ctx.drawImage(src, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 8 && (data[i] > 8 || data[i + 1] > 8 || data[i + 2] > 8))
        return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** 画完底图后校验：掉上下文、或「大画布空白 + 原图有内容」都判为绘制失败 */
export function drawOk(
  ctx: CanvasRenderingContext2D,
  src: CanvasSource,
  w: number,
  h: number,
): boolean {
  if (isContextLost(ctx)) return false;
  if (sampledHasContent(ctx, w, h)) return true;
  return !sourceHasContent(src);
}

/** 释放画布占用的内存/显存（大画布批量处理时必须主动释放） */
export function releaseCanvas(canvas: HTMLCanvasElement) {
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    /* 忽略 */
  }
}

/**
 * 把源图画到指定画布，并做空白校验；失败时重建画布 + 重新解码重试一次。
 * 返回成功使用的上下文；两次都画不上则返回 null（调用方应视为失败，不要继续编码）。
 */
export async function drawSourceChecked(
  url: string,
  canvasW: number,
  canvasH: number,
): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null> {
  const attempt = async (
    src: CanvasSource,
  ): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null> => {
    const canvas = document.createElement("canvas");
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, canvasW, canvasH);
    if (drawOk(ctx, src, canvasW, canvasH)) return { canvas, ctx };
    releaseCanvas(canvas);
    return null;
  };

  const first = await attempt(await loadDecoded(url));
  if (first) return first;

  // 重试：丢弃解码缓存 + 重建画布
  dropDecoded(url);
  const second = await attempt(await loadDecoded(url));
  return second;
}
