import { createApp } from './app.js';
import { createDataStore } from './data.js';

const port = Number(process.env.PORT) || 3000;
const store = createDataStore({ env: process.env });
const app = createApp({ db: store.db });
const server = app.listen(port, () => {
  const delivery = process.env.BREVO_API_KEY
    ? 'Brevo live delivery'
    : process.env.RESEND_API_KEY
      ? 'Resend live delivery'
      : 'preview mode (verification links appear in the dialog)';
  console.log(`Famiara waitlist is running at http://localhost:${port}`);
  console.log(`Data: ${store.label}`);
  console.log(`Email: ${delivery}`);
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Set PORT to a different number and try again.`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close(() => {
    Promise.resolve(store.db.close())
      .catch(() => {})
      .finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 3000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
