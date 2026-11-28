import fs from 'fs';
import path from 'path';
import os from 'os';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SERVER_ROOT = path.resolve(__dirname, '../../..');
const DEFAULT_AI_DIR = path.join(SERVER_ROOT, 'bin', 'realesrgan');

export const REALESRGAN_WIN_ZIP_URL =
  'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip';

let cachedResolution = null;
let installPromise = null;

function isFile(p) {
  try {
    return Boolean(p) && fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function findExeAndModels(rootDir, exeName, maxDepth = 3) {
  if (!rootDir || !fs.existsSync(rootDir)) return null;
  const queue = [{ dir: rootDir, depth: 0 }];

  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    const exePath = path.join(dir, exeName);
    if (isFile(exePath)) {
      const modelsDir = path.join(dir, 'models');
      if (fs.existsSync(modelsDir)) {
        return { exePath, modelsDir };
      }
    }
    if (depth >= maxDepth) continue;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isDirectory()) {
          queue.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
        }
      }
    } catch {}
  }
  return null;
}

export function resolveAiBinary(forceRefresh = false) {
  if (!forceRefresh && cachedResolution) return cachedResolution;

  const isWin = process.platform === 'win32';
  const exeName = isWin ? 'realesrgan-ncnn-vulkan.exe' : 'realesrgan-ncnn-vulkan';

  const envPath = process.env.REALESRGAN_PATH?.trim().replace(/^["']|["']$/g, '');
  if (envPath) {
    if (isFile(envPath)) {
      const modelsDir = path.join(path.dirname(envPath), 'models');
      cachedResolution = { available: fs.existsSync(modelsDir), exePath: envPath, modelsDir };
      return cachedResolution;
    }
    const foundEnv = findExeAndModels(envPath, exeName, 2);
    if (foundEnv) {
      cachedResolution = { available: true, ...foundEnv };
      return cachedResolution;
    }
  }

  const searchRoots = [
    DEFAULT_AI_DIR,
    path.join(SERVER_ROOT, 'bin'),
    path.join(path.resolve(SERVER_ROOT, '..'), 'bin'),
    path.join(os.homedir(), 'Downloads')
  ];

  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    searchRoots.push(dir.replace(/^["']|["']$/g, ''));
  }

  for (const root of searchRoots) {
    const found = findExeAndModels(root, exeName, root.endsWith('Downloads') ? 2 : 3);
    if (found) {
      cachedResolution = { available: true, ...found };
      return cachedResolution;
    }
  }

  cachedResolution = { available: false, exePath: null, modelsDir: null, installDir: DEFAULT_AI_DIR };
  return cachedResolution;
}

export function getAvailableModels(modelsDir) {
  if (!modelsDir || !fs.existsSync(modelsDir)) return [];
  try {
    const files = fs.readdirSync(modelsDir);
    const paramNames = new Set(files.filter((f) => f.endsWith('.param')).map((f) => f.replace(/\.param$/, '')));
    const binNames = new Set(files.filter((f) => f.endsWith('.bin')).map((f) => f.replace(/\.bin$/, '')));
    return [...paramNames].filter((name) => binNames.has(name));
  } catch {
    return [];
  }
}

export async function installAiEnhancerBinary() {
  const existing = resolveAiBinary(true);
  if (existing.available) return existing;

  if (installPromise) return installPromise;

  installPromise = (async () => {
    if (process.platform !== 'win32') {
      throw new Error('Automated setup currently supports Windows only.');
    }

    await fs.promises.mkdir(DEFAULT_AI_DIR, { recursive: true });
    const zipPath = path.join(DEFAULT_AI_DIR, 'realesrgan-windows.zip');

    try {
      const response = await fetch(REALESRGAN_WIN_ZIP_URL, { redirect: 'follow' });
      if (!response.ok || !response.body) {
        throw new Error(`Download failed with HTTP ${response.status}`);
      }

      const fileStream = fs.createWriteStream(zipPath);
      await pipeline(Readable.fromWeb(response.body), fileStream);

      await new Promise((resolve, reject) => {
        const ps = spawn('powershell', [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${DEFAULT_AI_DIR.replace(/'/g, "''")}' -Force`
        ]);
        let stderr = '';
        ps.stderr.on('data', (d) => { stderr += d.toString(); });
        ps.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(stderr.trim() || `Archive extract failed (${code})`));
        });
        ps.on('error', reject);
      });

      await fs.promises.unlink(zipPath).catch(() => {});

      const resolved = resolveAiBinary(true);
      if (!resolved.available) {
        throw new Error('Archive extracted but realesrgan-ncnn-vulkan.exe or models folder was not found.');
      }
      return resolved;
    } finally {
      installPromise = null;
    }
  })();

  return installPromise;
}
