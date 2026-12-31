import path from 'node:path';

export function mcpStdioLaunch({ appDir, appRequire, packagedExe = '', extraEnv = {} }) {
  const env = { ...process.env, ...extraEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ATTACH_CONSOLE;

  if (process.platform !== 'win32' && process.env.PHOTOSTUDIO_FORCE_STDIO_BRIDGE !== '1') {
    const exe = packagedExe || appRequire('electron');
    const args = packagedExe
      ? ['--mcp']
      : (process.platform === 'linux' ? [appDir, '--mcp', '--no-sandbox', '--disable-gpu'] : [appDir, '--mcp']);
    return { exe, args, env };
  }

  const exe = packagedExe || appRequire('electron');
  const bridgePath = packagedExe
    ? path.join(path.dirname(packagedExe), 'resources', 'app', 'mcp-stdio-bridge.js')
    : path.join(appDir, 'mcp-stdio-bridge.js');
  const args = [bridgePath];
  if (!packagedExe) args.push('--app-dir', appDir);
  env.ELECTRON_RUN_AS_NODE = '1';
  return { exe, args, env };
}
