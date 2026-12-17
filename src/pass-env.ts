export function passEnv(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env[`PASSE_${name}`];
}
