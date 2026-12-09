/**
 * 导入前校验：在生成任何缩略图 / 解码全尺寸原图之前，先把明显无效的文件挡掉，
 * 避免「垃圾任务排队」占用解码与画布资源（大批量导入时尤其明显）。
 *
 * 校验项：
 * 1. 魔数识别真实图片格式（挡掉改扩展名的非图片）；
 * 2. 与已导入列表 + 本批次内部去重（name + size + lastModified）；
 * 3. 单文件大小上限、单次导入数量上限、总数量上限。
 */

/** 单次最多导入张数 */
export const MAX_IMPORT_PER_BATCH = 500;
/** 累计最多保留张数 */
export const MAX_IMPORT_TOTAL = 3000;
/** 单文件上限：200MB */
export const MAX_IMPORT_FILE_SIZE = 200 * 1024 * 1024;

export interface ImportSkip {
  reason: string;
  names: string[];
}

export interface ImportValidationResult {
  accepted: File[];
  skipped: ImportSkip[];
}

const startsWith = (bytes: Uint8Array, sig: number[]) =>
  sig.length <= bytes.length && sig.every((b, i) => bytes[i] === b);

/** 读文件头并按魔数判断是否为浏览器可解码的图片格式 */
async function isRealImage(file: File): Promise<boolean> {
  try {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    // JPEG / PNG / GIF / BMP / TIFF / ICO
    if (
      startsWith(head, [0xff, 0xd8, 0xff]) ||
      startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ||
      startsWith(head, [0x47, 0x49, 0x46, 0x38]) ||
      startsWith(head, [0x42, 0x4d]) ||
      startsWith(head, [0x49, 0x49, 0x2a, 0x00]) ||
      startsWith(head, [0x4d, 0x4d, 0x00, 0x2a]) ||
      startsWith(head, [0x00, 0x00, 0x01, 0x00])
    )
      return true;
    // WebP：RIFF....WEBP
    if (
      startsWith(head, [0x52, 0x49, 0x46, 0x46]) &&
      startsWith(head.subarray(8), [0x57, 0x45, 0x42, 0x50])
    )
      return true;
    // AVIF / HEIC / HEIF：'....ftyp' + brand
    if (startsWith(head.subarray(4), [0x66, 0x74, 0x79, 0x70])) return true;
    return false;
  } catch {
    return false;
  }
}

/** 生成去重指纹（同名 + 同大小 + 同修改时间视为同一张） */
function fingerprint(file: Pick<File, "name" | "size" | "lastModified">) {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
}

/**
 * 校验并筛选待导入文件。
 * @param files 本次选中的文件
 * @param existing 已导入的原图列表（用于去重与总量上限）
 */
export async function validateImportFiles(
  files: File[],
  existing: { name: string; size: number }[],
): Promise<ImportValidationResult> {
  const skipped: ImportSkip[] = [];
  const pushSkip = (reason: string, name: string) => {
    const found = skipped.find((s) => s.reason === reason);
    if (found) found.names.push(name);
    else skipped.push({ reason, names: [name] });
  };

  const existingKeys = new Set(
    existing.map((o) => `${o.name}\u0000${o.size}`),
  );
  const batchKeys = new Set<string>();
  const accepted: File[] = [];
  const remainingTotal = Math.max(0, MAX_IMPORT_TOTAL - existing.length);
  const cap = Math.min(MAX_IMPORT_PER_BATCH, remainingTotal);

  for (const file of files) {
    if (accepted.length >= cap) {
      pushSkip("超出导入上限", file.name);
      continue;
    }
    // 快速前置过滤：扩展名 mime 明显不是图片
    if (file.type && !file.type.startsWith("image/")) {
      pushSkip("非图片格式", file.name);
      continue;
    }
    if (file.size === 0 || file.size > MAX_IMPORT_FILE_SIZE) {
      pushSkip("文件过大或为空", file.name);
      continue;
    }
    // 本批次内去重（用完整指纹）
    const fp = fingerprint(file);
    if (batchKeys.has(fp)) {
      pushSkip("重复文件", file.name);
      continue;
    }
    batchKeys.add(fp);
    // 与已导入列表去重（已有条目没有 lastModified，用 name + size）
    const loose = `${file.name}\u0000${file.size}`;
    if (existingKeys.has(loose)) {
      pushSkip("已存在", file.name);
      continue;
    }
    existingKeys.add(loose);
    // 魔数校验真实格式
    if (!(await isRealImage(file))) {
      pushSkip("无法识别的图片格式", file.name);
      continue;
    }
    accepted.push(file);
  }

  return { accepted, skipped };
}

/** 把跳过原因汇总成一句提示文案 */
export function formatSkipSummary(skipped: ImportSkip[]): string {
  return skipped
    .map((s) => {
      const n = s.names.length;
      const sample = s.names.slice(0, 2).join("、");
      return `${s.reason} ${n} 张${sample ? `（${sample}${n > 2 ? "…" : ""}）` : ""}`;
    })
    .join("；");
}
