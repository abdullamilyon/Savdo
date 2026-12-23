// Startup tekshiruvi: ruxsat deklaratsiyasi yo'q route bo'lsa server ishga tushmaydi (Dizayn.txt §5.2).
import { routePolicy, type RoutePolicy } from './policy-map.js';

export function assertRoutePolicies(routes: readonly string[], policy: Record<string, RoutePolicy> = routePolicy): void {
  const missing = routes.filter((r) => !(r in policy));
  if (missing.length) {
    throw new Error(`ruxsat deklaratsiyasi yo'q route lar (policy-map.ts ga qo'shing):\n${missing.join('\n')}`);
  }
}

// Policy da bor, lekin route yo'q — eskirgan yozuv. Test ushlaydi, startup bloklamaydi.
export function stalePolicies(routes: readonly string[], policy: Record<string, RoutePolicy> = routePolicy): string[] {
  const set = new Set(routes);
  return Object.keys(policy).filter((k) => !set.has(k));
}
