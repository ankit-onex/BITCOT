import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

const client = new SecretsManagerClient({});
const cache = new Map<string, { value: string; expires: number }>();
const TTL_MS = 5 * 60 * 1000; // re-read every 5 min so rotated secrets are picked up

/** Secrets are read at runtime (never stored in env vars or the deployment package). */
export async function getSecret(arn: string): Promise<string> {
  const hit = cache.get(arn);
  if (hit && hit.expires > Date.now()) return hit.value;
  const out = await client.send(new GetSecretValueCommand({ SecretId: arn }));
  if (!out.SecretString) throw new Error(`Secret ${arn} has no string value`);
  cache.set(arn, { value: out.SecretString, expires: Date.now() + TTL_MS });
  return out.SecretString;
}

export async function getJsonSecret<T>(arn: string): Promise<T> {
  return JSON.parse(await getSecret(arn)) as T;
}

export function clearSecretCache(): void {
  cache.clear();
}
