/**
 * Reads the files described in upstream's docs/FORMAT.md.
 *
 * Adapted from TalktoFit 3D Exercises v2.0.2 (commit bb23e63),
 * Copyright (c) 2026 Mustafa Cihat Aykaş, MIT License. See THIRD_PARTY_NOTICES.md.
 * EVOLV: files come from an injected loader (cache, integrity check,
 * offline) instead of a direct fetch.
 */
export type Sex = 'male' | 'female'
export type Vec3 = [number, number, number]

export interface Framing {
  center: Vec3
  from: Vec3
  height: number
  width: number
  radius?: number
}

export interface Header {
  layout: Record<string, [offset: number, bytes: number]>
  counts: number[]
  colors: number[]
}

export interface ClipHeader extends Header {
  rig: string
  rigHash: string
  fps: number
  steps: number[][]
  paths: Record<string, string>
  offsets?: string[]
  timings?: Record<string, string>
  overheadSwitch?: string
  prop?: string
  propJoints?: string[]
  stationary?: string
  /** Machines that stand still: name, position, and turn as a quaternion. */
  pieces?: [string, number, number, number, number, number, number, number][]
  /** Machine parts that move as they are. Their places are in the section `<path>Rigid`. */
  rigid?: string[]
  parts?: number[][]
  /** Height of a water surface. */
  water?: number
  shadows?: [number, number, number, number][]
  bounds?: [Vec3, Vec3]
  camera: Framing
  guides?: Record<string, Framing>
}

export interface RigHeader extends Header {
  joints: string[]
}

type Numbers = Float32Array | Uint16Array | Uint8Array
type Maker<T extends Numbers> = {
  new (buffer: ArrayBuffer, offset: number, length: number): T
  BYTES_PER_ELEMENT: number
}

export class Asset<H extends Header = Header> {
  readonly header: H
  private readonly bytes: ArrayBuffer
  private readonly start: number

  constructor(header: H, bytes: ArrayBuffer, start = 0) {
    this.header = header
    this.bytes = bytes
    this.start = start
  }

  has(key: string) {
    return key in this.header.layout
  }

  array<T extends Numbers>(key: string, Type: Maker<T>): T {
    const span = this.header.layout[key]
    if (!span) throw new Error(`Missing section "${key}"`)
    const [offset, size] = span
    const from = this.start + offset
    if (offset < 0 || from + size > this.bytes.byteLength || size % Type.BYTES_PER_ELEMENT) {
      throw new Error(`Damaged section "${key}"`)
    }
    return new Type(this.bytes, from, size / Type.BYTES_PER_ELEMENT)
  }

  floats(key: string) {
    return this.array(key, Float32Array)
  }
}

/** A clip is one file: "TTF1", the payload offset, a JSON header, the payload. */
export function readClip(bytes: ArrayBuffer): Asset<ClipHeader> {
  const view = new DataView(bytes)
  if (bytes.byteLength < 16 || view.getUint32(0) !== 0x54544631) throw new Error('Not a TTF1 clip')
  const start = view.getUint32(4, true)
  if (start < 16 || start % 16 || start >= bytes.byteLength) throw new Error('Damaged TTF1 clip')
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 8, start - 8))) as ClipHeader
  return new Asset(header, bytes, start)
}

/** Every shared equipment file a clip needs, each once. */
export function equipmentOf(h: ClipHeader): string[] {
  return [...new Set([h.prop, h.stationary, ...(h.pieces ?? []).map((p) => p[0]), ...(h.rigid ?? [])].filter((n): n is string => !!n))]
}

/** Where the bytes come from: the browser's asset store, or the disk in scripts and tests. */
export type Loader = (path: string, signal?: AbortSignal) => Promise<ArrayBuffer>

const text = (bytes: ArrayBuffer) => new TextDecoder().decode(new Uint8Array(bytes))

/** Reads clips, and keeps the parsed rigs and equipment that many clips share. */
export class Library {
  private readonly shared = new Map<string, Promise<Asset>>()
  private readonly load: Loader

  constructor(load: Loader) {
    this.load = load
  }

  async clip(id: string, sex: Sex, signal?: AbortSignal) {
    return readClip(await this.load(`clips/${id}-${sex}.bin`, signal))
  }

  rig(name: string) {
    return this.pair('rigs', name) as Promise<Asset<RigHeader>>
  }

  equipment(name: string) {
    return this.pair('equipment', name)
  }

  skin(sex: Sex) {
    return this.load(`skins/${sex}.jpg`)
  }

  /** Forget equipment that is no longer on screen; the bytes stay in the device cache. */
  release(keep: Set<string>) {
    for (const key of this.shared.keys()) if (key.startsWith('equipment/') && !keep.has(key.slice(10))) this.shared.delete(key)
  }

  private pair(folder: string, name: string) {
    const path = `${folder}/${name}`
    let asset = this.shared.get(path)
    if (!asset) {
      asset = Promise.all([this.load(`${path}.json`), this.load(`${path}.bin`)]).then(([header, bytes]) => new Asset(JSON.parse(text(header)) as Header, bytes))
      // A failed download may be tried again.
      asset.catch(() => this.shared.delete(path))
      this.shared.set(path, asset)
    }
    return asset
  }
}
