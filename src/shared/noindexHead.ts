/**
 * Route `head` for pages that must never be indexed (app, auth, admin). Its own module on purpose: route options
 * other than components (`head`, `validateSearch`, `params`) stay in the client entry chunk, so whatever they import
 * loads on every page, marketing included (docs/12 §7.5, scripts/checkMarketingJs.ts).
 */
export const noindexHead = (title: string) => () => ({
  meta: [{ title: `${title} · VizCad` }, { name: 'robots', content: 'noindex, nofollow' }],
})
