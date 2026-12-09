/**
 * 生成图片缩略图 / 预览大图，返回 objectURL。
 * - 输入：File / Blob / 图片 objectURL（如裁剪后的新图）
 * - 作用：右侧列表卡片只展示小图，预览区也用降采样大图，避免一次性解码大量全尺寸大图
 *   导致的卡顿与内存暴涨。
 * - 解码与绘制统一走 canvasSafe：ImageBitmap 持有解码像素 + 画完校验 + 失败重试，
 *   避免 WebView2 上偶发「画布空白」产出黑图。解码失败 / 画布空白一律返回 null
 *   （调用方保持原样即可，不会抛异常）。
 */
import { drawSourceChecked, loadDecoded, releaseCanvas, sourceSize } from "./canvasSafe";

/** Blob 输入临时转成 objectURL，供统一解码路径使用 */
function toUrl(source: Blob | string): { url: string; own: boolean } {
  return typeof source === "string"
    ? { url: source, own: false }
    : { url: URL.createObjectURL(source), own: true };
}

/** 画布内容按候选格式依次编码，返回第一个成功的 objectURL */
async function encodeCanvas(
  canvas: HTMLCanvasElement,
  candidates: Array<{ type: string; quality: number }>,
): Promise<string | null> {
  for (const { type, quality } of candidates) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, type, quality),
    );
    if (blob) return URL.createObjectURL(blob);
  }
  return null;
}

/** 按最长边算出目标尺寸 */
function fitSize(width: number, height: number, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    w: Math.max(1, Math.round(width * scale)),
    h: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * 生成单级缩略图，返回 objectURL + 原图真实像素尺寸。
 * 导入时先跑 480px 这一级让卡片立刻可见，再后台补 2048px 预览大图，
 * 避免「一次性解码 + 两级编码」把首屏卡住。
 */
export async function createScaledMeta(
  source: Blob | string,
  maxEdge: number,
  candidates: Array<{ type: string; quality: number }> = [
    { type: "image/webp", quality: 0.88 },
    { type: "image/jpeg", quality: 0.9 },
  ],
): Promise<{ url: string | null; width: number; height: number }> {
  const { url, own } = toUrl(source);
  try {
    const src = await loadDecoded(url);
    const { w: width, h: height } = sourceSize(src);
    if (width === 0 || height === 0) return { url: null, width: 0, height: 0 };
    const { w, h } = fitSize(width, height, maxEdge);
    const drawn = await drawSourceChecked(url, w, h);
    if (!drawn) return { url: null, width, height };
    const out = await encodeCanvas(drawn.canvas, candidates);
    releaseCanvas(drawn.canvas);
    return { url: out, width, height };
  } catch {
    return { url: null, width: 0, height: 0 };
  } finally {
    if (own) URL.revokeObjectURL(url);
  }
}

/** 生成缩略图（最长边 maxEdge，webp/jpeg），返回 objectURL */
export async function createThumbUrl(
  source: Blob | string,
  maxEdge = 480,
): Promise<string | null> {
  const { url } = await createScaledMeta(source, maxEdge, [
    { type: "image/webp", quality: 0.82 },
    { type: "image/jpeg", quality: 0.85 },
  ]);
  return url;
}

/**
 * 一次解码生成「缩略图 + 预览大图」，并回传原图真实像素尺寸。
 *
 * 背景：预览区之前每次都直接解码全尺寸原图来显示/合成，超大照片（尤其叠加多个
 * 水印时）一次就能把 WebView2 主线程打满、表现为「点击原图后卡死」。
 * 这里在导入/生成时对同一张原图只完整解码一次，同时产出：
 * - thumbUrl：右栏卡片小图（约 480px）
 * - displayUrl：预览区显示与预览合成用的降采样大图（约 2048px）
 * 导出与批量处理仍然使用全尺寸原图 url，不受影响。
 */
export async function createThumbAndDisplay(
  source: Blob | string,
  thumbMax = 480,
  displayMax = 2048,
  /** 小图就绪回调：先回写卡片小图，让列表立刻可见，大图继续在后台生成 */
  onThumb?: (url: string, width: number, height: number) => void,
): Promise<{
  thumbUrl: string | null;
  displayUrl: string | null;
  width: number;
  height: number;
}> {
  const { url, own } = toUrl(source);
  try {
    const src = await loadDecoded(url);
    const { w: width, h: height } = sourceSize(src);
    if (width === 0 || height === 0)
      return { thumbUrl: null, displayUrl: null, width: 0, height: 0 };

    const encodeScaled = async (maxEdge: number): Promise<string | null> => {
      const { w, h } = fitSize(width, height, maxEdge);
      const drawn = await drawSourceChecked(url, w, h);
      if (!drawn) return null;
      const out = await encodeCanvas(drawn.canvas, [
        { type: "image/webp", quality: 0.88 },
        { type: "image/jpeg", quality: 0.9 },
      ]);
      releaseCanvas(drawn.canvas);
      return out;
    };

    const thumbUrl = await encodeScaled(thumbMax);
    if (thumbUrl) onThumb?.(thumbUrl, width, height);
    const displayUrl = await encodeScaled(displayMax);
    return { thumbUrl, displayUrl, width, height };
  } catch {
    return { thumbUrl: null, displayUrl: null, width: 0, height: 0 };
  } finally {
    if (own) URL.revokeObjectURL(url);
  }
}
