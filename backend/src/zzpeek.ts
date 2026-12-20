import { prisma as p } from "./config/prisma";
(async () => {
  const roles = await p.user.groupBy({ by: ["role", "isActive"], _count: { _all: true } });
  const cats = await p.staff.groupBy({ by: ["staffCategory"], _count: { _all: true } });
  const owner = await p.user.findMany({ where: { role: { in: ["SUPER_ADMIN", "ADMIN", "PRINCIPAL"] } }, select: { id: true, role: true, isActive: true, staff: { select: { staffCategory: true } } } });
  console.log(JSON.stringify({ roles, cats, owner }));
  process.exit(0);
})().catch((e) => { console.error(String(e.message).slice(-250)); process.exit(1); });
