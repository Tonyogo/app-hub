import fs from 'node:fs/promises';
import path from 'node:path';
import { execSync } from 'node:child_process';

const action = process.argv[2] || 'pull';
const dataDir = path.resolve(process.env.DATA_DIR || './data');
const configPath = path.join(dataDir, 'config.json');

async function pullConfig(): Promise<void> {
  console.log('📥 Pulling runtime_config from Cloudflare KV (CONFIG_KV)...');
  await fs.mkdir(dataDir, { recursive: true });

  let raw: string;
  try {
    raw = execSync('npx wrangler kv:key get --binding=CONFIG_KV runtime_config', {
      encoding: 'utf-8',
      stdio: ['inherit', 'pipe', 'inherit'],
    }).trim();
  } catch {
    console.error('❌ Failed to fetch runtime_config from Cloudflare KV via wrangler.');
    process.exit(1);
  }

  if (!raw) {
    console.warn('⚠️ Remote runtime_config is empty. Nothing written to data/config.json.');
    return;
  }

  try {
    const parsed = JSON.parse(raw);
    const formatted = JSON.stringify(parsed, null, 2) + '\n';
    await fs.writeFile(configPath, formatted, 'utf-8');
    console.log(`✅ Successfully synced remote config to ${configPath}`);
  } catch {
    console.error(
      '❌ Remote value is not valid JSON. Content was not written to data/config.json.'
    );
    process.exit(1);
  }
}

async function pushConfig(): Promise<void> {
  console.log(`📤 Pushing ${configPath} to Cloudflare KV (CONFIG_KV)...`);
  try {
    await fs.access(configPath);
  } catch {
    console.error(`❌ Local config file not found: ${configPath}`);
    process.exit(1);
  }

  const content = await fs.readFile(configPath, 'utf-8');
  try {
    JSON.parse(content);
  } catch {
    console.error(`❌ ${configPath} contains invalid JSON. Please fix it before pushing.`);
    process.exit(1);
  }

  try {
    execSync(`npx wrangler kv:key put --binding=CONFIG_KV runtime_config --path="${configPath}"`, {
      encoding: 'utf-8',
      stdio: 'inherit',
    });
    console.log(`✅ Successfully pushed ${configPath} to Cloudflare KV (CONFIG_KV)`);
  } catch {
    console.error('❌ Failed to push config to Cloudflare KV via wrangler.');
    process.exit(1);
  }
}

async function main(): Promise<void> {
  if (action === 'pull') {
    await pullConfig();
  } else if (action === 'push') {
    await pushConfig();
  } else {
    console.error(`Unknown action "${action}". Use "pull" or "push".`);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
