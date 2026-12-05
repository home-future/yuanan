import { deflateSync } from "node:zlib";

/** RGBA 图像，每像素 4 字节，行优先。 */
export interface Image {
  w: number;
  h: number;
  data: Uint8Array;
}

export function createImage(w: number, h: number): Image {
  return { w, h, data: new Uint8Array(w * h * 4) };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

/** 最小的 PNG 编码器（RGBA 8 位，不带滤波），不依赖第三方包。 */
export function encodePng(img: Image): Uint8Array {
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, img.w);
  hv.setUint32(4, img.h);
  header.set([8, 6, 0, 0, 0], 8);
  const raw = new Uint8Array((img.w * 4 + 1) * img.h);
  for (let y = 0; y < img.h; y++) {
    raw[y * (img.w * 4 + 1)] = 0;
    raw.set(img.data.subarray(y * img.w * 4, (y + 1) * img.w * 4), y * (img.w * 4 + 1) + 1);
  }
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", new Uint8Array()),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** 非透明像素的包围盒；全透明时返回 null。 */
export function opaqueBounds(img: Image): { x: number; y: number; w: number; h: number } | null {
  let x0 = img.w;
  let y0 = img.h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if ((img.data[(y * img.w + x) * 4 + 3] ?? 0) > 0) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export interface PackedAtlas {
  image: Image;
  /** Phaser JSON 图集（hash 格式）。 */
  json: {
    frames: Record<
      string,
      {
        frame: { x: number; y: number; w: number; h: number };
        rotated: false;
        trimmed: boolean;
        spriteSourceSize: { x: number; y: number; w: number; h: number };
        sourceSize: { w: number; h: number };
      }
    >;
    meta: {
      app: string;
      image: string;
      format: "RGBA8888";
      size: { w: number; h: number };
      scale: "1";
    };
  };
}

/**
 * 裁边后按高度排序的货架式打包，单页，宽 ≤ maxSize。
 * （ADR 0009 选的 free-tex-packer-core 换成了这个无依赖实现，输出同样是 Phaser 的 JSON hash 图集。）
 */
export function packAtlas(
  imageName: string,
  frames: { name: string; img: Image }[],
  maxSize = 2048,
): PackedAtlas {
  const PAD = 2;
  const items = frames.map(({ name, img }) => {
    const b = opaqueBounds(img) ?? { x: 0, y: 0, w: 1, h: 1 };
    return { name, img, b };
  });
  const totalArea = items.reduce((n, i) => n + (i.b.w + PAD) * (i.b.h + PAD), 0);
  let width = 256;
  while (width < maxSize && width * width < totalArea * 1.3) width *= 2;
  const sorted = [...items].sort((a, b) => b.b.h - a.b.h || a.name.localeCompare(b.name));
  const placed: { item: (typeof items)[number]; x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const item of sorted) {
    if (x + item.b.w + PAD > width) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    placed.push({ item, x, y });
    x += item.b.w + PAD;
    shelf = Math.max(shelf, item.b.h + PAD);
  }
  const height = Math.ceil((y + shelf) / 4) * 4;
  if (height > maxSize) throw new Error(`图集 ${imageName} 超过 ${maxSize}×${maxSize}`);

  const image = createImage(width, height);
  const json: PackedAtlas["json"] = {
    frames: {},
    meta: {
      app: "tools/assets/procgen",
      image: imageName,
      format: "RGBA8888",
      size: { w: width, h: height },
      scale: "1",
    },
  };
  for (const { item, x: px, y: py } of placed.sort((a, b) =>
    a.item.name.localeCompare(b.item.name),
  )) {
    const { img, b } = item;
    for (let row = 0; row < b.h; row++) {
      const src = ((b.y + row) * img.w + b.x) * 4;
      image.data.set(img.data.subarray(src, src + b.w * 4), ((py + row) * width + px) * 4);
    }
    json.frames[item.name] = {
      frame: { x: px, y: py, w: b.w, h: b.h },
      rotated: false,
      trimmed: b.w !== img.w || b.h !== img.h,
      spriteSourceSize: { x: b.x, y: b.y, w: b.w, h: b.h },
      sourceSize: { w: img.w, h: img.h },
    };
  }
  return { image, json };
}
