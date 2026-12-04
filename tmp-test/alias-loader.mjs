// ESM resolve 钩子：
// 1) 把 TS paths 别名（@/...）映射到编译后的 dist 文件；
// 2) @/data/local-store 重定向到内存桩，避免读取浏览器 localStorage；
// 3) bundler 模式产物的相对/别名导入可能缺 .js 后缀，这里补上。
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const distRoot = new URL('./dist/', import.meta.url)

function resolveFileUrl(rel) {
  const candidates = [rel, `${rel}.js`, `${rel}/index.js`]
  for (const candidate of candidates) {
    const url = new URL(candidate, distRoot)
    if (existsSync(fileURLToPath(url))) return url.href
  }
  return null
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    // 单元测试（GAP_LOCAL_STORE=stub）用内存桩；集成校验走真实 local-store。
    const rel = specifier === '@/data/local-store' && process.env.GAP_LOCAL_STORE === 'stub'
      ? 'tmp-test/stubs/local-store.js'
      : `frontend/src/${specifier.slice(2)}.js`
    const href = resolveFileUrl(rel)
    if (href) return { url: href, shortCircuit: true }
    throw new Error(`别名未命中文件：${specifier}`)
  }
  // 相对导入但缺扩展名（.../rules 而非 .../rules.js）
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-zA-Z0-9]+$/.test(specifier)) {
    try {
      return await nextResolve(specifier, context)
    } catch (error) {
      const base = context.parentURL ? new URL(specifier, context.parentURL) : null
      if (base) {
        const withJs = new URL(`${base.pathname}.js`, base).href
        if (existsSync(fileURLToPath(withJs))) return { url: withJs, shortCircuit: true }
      }
      throw error
    }
  }
  return nextResolve(specifier, context)
}
