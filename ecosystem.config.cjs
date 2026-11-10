module.exports = {
  apps: [
    {
      name: 'app-hub',
      script: './node_modules/.bin/tsx',
      args: 'src/node/server.ts',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
