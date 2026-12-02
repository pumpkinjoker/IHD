export function syncMasterData(data: unknown, env?: NodeJS.ProcessEnv, request?: typeof fetch): Promise<{ employees: number; teams: number }>;
export function runMasterDataSync(args?: string[], env?: NodeJS.ProcessEnv, request?: typeof fetch): Promise<{ skipped: true } | { employees: number; teams: number }>;
