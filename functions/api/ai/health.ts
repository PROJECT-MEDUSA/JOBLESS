// GET /api/ai/health — Pages routing is exact-match, so this subpath needs its
// own route file. The handler lives in ../ai.ts; both routes share one
// implementation. Never returns the key — only whether one is configured.
export { onRequestGet } from '../ai';