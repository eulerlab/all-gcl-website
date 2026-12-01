/**
 * Runs the static edition's API (src/static/api.ts) in Node on an exported data folder.
 * Used by backend/scripts/static_parity.py to compare it with the Python API.
 *   node static-api-node.mjs <data dir> <queries.json> <out.json>
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setLoader } from '../src/static/data'
import { handle } from '../src/static/api'

const [dataDir, queriesFile, outFile] = process.argv.slice(2)
setLoader(async (p) => new Uint8Array(await readFile(join(dataDir, p))))
const queries = JSON.parse(await readFile(queriesFile, 'utf8'))
const out: any[] = []
for (const q of queries) {
  const t = performance.now()
  try {
    const res = await handle(q.method, q.path, q.body)
    out.push({ ok: true, ms: performance.now() - t, res })
  } catch (e: any) {
    out.push({ ok: false, error: String(e?.message || e), status: e?.status })
  }
}
await writeFile(outFile, JSON.stringify(out, (_k, v) => (ArrayBuffer.isView(v) ? Array.from(v as any) : v)))
