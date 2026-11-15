// pm2: pm2 start ecosystem.config.cjs && pm2 save
// Configuration comes from bridge/.env (loaded by node --env-file) or the process environment.
module.exports = {
  apps: [
    {
      name: 'emon-bridge',
      cwd: __dirname,
      script: 'src/index.js',
      node_args: '--env-file-if-exists=.env',
      instances: 1, // single instance: the queue file is not shared between processes
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 50,
      restart_delay: 5000,
      kill_timeout: 40000, // > HTTP_TIMEOUT_MS so the in-flight request and queue save can finish
      max_memory_restart: '256M',
      time: true,
    },
  ],
};
