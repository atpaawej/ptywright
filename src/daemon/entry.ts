import { startDaemonServer } from './server.js';
import { defaultSocketPath } from './protocol.js';

const socketPath = process.argv[2] || defaultSocketPath();

const handle = await startDaemonServer(socketPath);

const cleanExit = async () => {
  await handle.close();
  process.exit(0);
};

process.on('SIGINT', () => void cleanExit());
process.on('SIGTERM', () => void cleanExit());
