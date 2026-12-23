/**
 * server/matching/vectorStore.ts
 * 职责：基于 sqlite-vec 的物品向量存取与 KNN 检索。
 *   - item_vec_index：vec0 虚拟表，一行一个向量（text / image），共享 Chinese-CLIP 512 维空间；
 *     元数据列 category / item_type 用于 KNN 时硬过滤同分类、异类型；
 *   - item_vector_meta：记录文本 / 图片 hash，内容未变时复用向量，变化时自动重算。
 */
import crypto from 'node:crypto'
import db, { VECTOR_STORE_READY } from '../db'
import type { LostItem } from '../../src/types'
import {
  CLIP_MODEL_ID,
  embedClipItem,
  type ClipEmbedding
} from './clip'

export interface StoredVectors {
  textVector: number[] | null
  imageVector: number[] | null
}

export interface VecHit {
  itemId: string
  kind: 'text' | 'image'
  distance: number
}

export function vectorText(item: Pick<LostItem, 'title' | 'description'>): string {
  const title = (item.title || '').trim()
  const description = (item.description || '').trim()
  return description ? `${title}。${description}` : title
}

function hash(value: string): string {
  return crypto.createHash('sha1').update(`${CLIP_MODEL_ID}\n${value}`).digest('hex')
}

function readMeta(itemId: string): {
  model: string
  text_hash: string
  image_hash: string
} | undefined {
  return db
    .prepare('SELECT model, text_hash, image_hash FROM item_vector_meta WHERE item_id = ?')
    .get(itemId) as { model: string; text_hash: string; image_hash: string } | undefined
}

function readVectors(itemId: string): StoredVectors {
  const rows = db
    .prepare(
      `SELECT kind, vec_to_json(embedding) AS vec_json FROM item_vec_index WHERE item_id = ?`
    )
    .all(itemId) as { kind: string; vec_json: string }[]
  const result: StoredVectors = { textVector: null, imageVector: null }
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.vec_json) as unknown
      if (!Array.isArray(parsed) || parsed.length === 0) continue
      const vector = parsed.map(Number)
      if (row.kind === 'text') result.textVector = vector
      if (row.kind === 'image') result.imageVector = vector
    } catch {
      // 忽略损坏向量，后续会按 meta 判断是否重算
    }
  }
  return result
}

function saveVectors(item: LostItem, embedding: ClipEmbedding): void {
  if (!VECTOR_STORE_READY) return
  const deleteRows = db.prepare('DELETE FROM item_vec_index WHERE item_id = ?')
  const insertRow = db.prepare(
    `INSERT INTO item_vec_index (vector_id, item_id, kind, category, item_type, embedding)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
  const upsertMeta = db.prepare(
    `INSERT INTO item_vector_meta (item_id, model, text_hash, image_hash, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET
       model = excluded.model,
       text_hash = excluded.text_hash,
       image_hash = excluded.image_hash,
       updated_at = excluded.updated_at`
  )
  const now = Date.now()
  const text = vectorText(item)
  const textHash = hash(`${item.category}\n${item.type}\n${text}`)
  const imageHash = item.image ? hash(`${item.category}\n${item.type}\n${item.image}`) : ''
  db.transaction(() => {
    deleteRows.run(item.id)
    insertRow.run(
      `${item.id}:text`,
      item.id,
      'text',
      item.category,
      item.type,
      JSON.stringify(embedding.textVector)
    )
    if (embedding.imageVector && item.image) {
      insertRow.run(
        `${item.id}:image`,
        item.id,
        'image',
        item.category,
        item.type,
        JSON.stringify(embedding.imageVector)
      )
    }
    upsertMeta.run(item.id, CLIP_MODEL_ID, textHash, imageHash, now)
  })()
}

/** 确保物品向量已存在且与当前内容一致；返回可直接用于 KNN 查询的向量 */
export async function ensureItemVectors(item: LostItem): Promise<StoredVectors> {
  if (!VECTOR_STORE_READY) {
    throw new Error('sqlite-vec 扩展未加载，向量匹配不可用')
  }
  const text = vectorText(item)
  const textHash = hash(`${item.category}\n${item.type}\n${text}`)
  const imageHash = item.image ? hash(`${item.category}\n${item.type}\n${item.image}`) : ''
  const meta = readMeta(item.id)
  if (
    meta &&
    meta.model === CLIP_MODEL_ID &&
    meta.text_hash === textHash &&
    meta.image_hash === imageHash
  ) {
    const stored = readVectors(item.id)
    if (stored.textVector) return stored
  }
  const embedding = await embedClipItem(text, item.image ?? null)
  if (embedding.textVector.length === 0) {
    throw new Error('Chinese-CLIP 文本向量为空')
  }
  saveVectors(item, embedding)
  return { textVector: embedding.textVector, imageVector: embedding.imageVector }
}

/** 物品离开 active 状态 / 被删除时清理向量与元信息，避免 KNN 命中无效记录 */
export function removeItemVectors(itemId: string): void {
  if (!VECTOR_STORE_READY) return
  db.transaction(() => {
    db.prepare('DELETE FROM item_vec_index WHERE item_id = ?').run(itemId)
    db.prepare('DELETE FROM item_vector_meta WHERE item_id = ?').run(itemId)
  })()
}

/** 在 sqlite-vec 索引中做余弦 KNN（先按同分类、异类型硬过滤） */
export function knnQuery(
  queryVector: number[],
  category: string,
  itemType: string,
  k: number
): VecHit[] {
  if (!VECTOR_STORE_READY) {
    throw new Error('sqlite-vec 扩展未加载，向量匹配不可用')
  }
  const rows = db
    .prepare(
      `SELECT item_id, kind, distance
       FROM item_vec_index
       WHERE embedding MATCH ? AND k = ? AND category = ? AND item_type = ?
       ORDER BY distance`
    )
    .all(JSON.stringify(queryVector), k, category, itemType) as {
    item_id: string
    kind: string
    distance: number
  }[]
  return rows
    .filter((row) => row.kind === 'text' || row.kind === 'image')
    .map((row) => ({
      itemId: row.item_id,
      kind: row.kind as 'text' | 'image',
      distance: Number(row.distance)
    }))
}
