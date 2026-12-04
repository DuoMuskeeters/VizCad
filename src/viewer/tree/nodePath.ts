// Its own module: the file route's `validateSearch` (client entry chunk, every page) needs only this (docs/12 §7.5).
const PATH = /^0(\.(0|[1-9]\d{0,5}))*$/

/** A path as the URL may carry it (`?node=`): `0`, `0.3.2`; at most 64 levels. */
export const isNodePath = (value: unknown): value is string => typeof value === 'string' && value.length <= 448 && PATH.test(value)
