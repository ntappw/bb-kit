// 02.12.2026 Вся работа – в app.tsx; пустая серверная часть нужна сборке bb (bb plugin build требует bb.server).
import type { BbPluginApi } from '@get-bb/plugin-sdk';

export default function plugin(_bb: BbPluginApi) {}
