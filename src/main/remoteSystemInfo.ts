import { spawn } from 'node:child_process';
import os from 'node:os';
import type {
  RemoteSystemActionId,
  RemoteSystemInfo,
} from '../shared/types';
import type { Win32InputController } from './win32Input';

export function collectRemoteSystemInfo(displaysCount: number): RemoteSystemInfo {
  const cpus = os.cpus();
  const nets = os.networkInterfaces();
  const localIps: string[] = [];
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        localIps.push(info.address);
      }
    }
  }

  let username = 'Usuário';
  try {
    username = os.userInfo().username || username;
  } catch {
    // Fallback
  }

  return {
    hostname: os.hostname(),
    platform: process.platform,
    osRelease: os.release(),
    arch: process.arch,
    cpuModel: cpus[0]?.model?.trim() || 'CPU',
    cpuCores: cpus.length || 1,
    totalMemBytes: os.totalmem(),
    freeMemBytes: os.freemem(),
    uptimeSec: Math.round(os.uptime()),
    localIps,
    username,
    displaysCount: Math.max(1, displaysCount),
  };
}

export function executeRemoteSystemAction(
  action: RemoteSystemActionId,
  win32Input?: Win32InputController | null,
): { ok: boolean; message?: string; error?: string } {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      error: 'Ações de sistema remoto estão disponíveis apenas no Windows.',
    };
  }

  try {
    switch (action) {
      case 'lock-workstation': {
        if (win32Input && win32Input.lockWorkstation()) {
          return { ok: true, message: 'Sessão do Windows bloqueada.' };
        }
        const child = spawn(
          'rundll32.exe',
          ['user32.dll,LockWorkStation'],
          { detached: true, stdio: 'ignore', windowsHide: true },
        );
        child.unref();
        return { ok: true, message: 'Sessão do Windows bloqueada.' };
      }

      case 'open-task-manager': {
        const child = spawn('taskmgr.exe', [], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        return { ok: true, message: 'Gerenciador de Tarefas aberto.' };
      }

      case 'restart-pc': {
        const child = spawn(
          'shutdown.exe',
          [
            '/r',
            '/t',
            '10',
            '/c',
            'Reinicialização solicitada pelo NavEasy Remote (10 segundos).',
          ],
          { detached: true, stdio: 'ignore', windowsHide: true },
        );
        child.unref();
        return {
          ok: true,
          message:
            'Reinicialização agendada para 10 segundos (você pode cancelar em Ações).',
        };
      }

      case 'cancel-restart': {
        const child = spawn('shutdown.exe', ['/a'], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.unref();
        return { ok: true, message: 'Reinicialização cancelada.' };
      }

      default:
        return { ok: false, error: 'Ação de sistema desconhecida.' };
    }
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Falha ao executar ação no Windows.',
    };
  }
}
