require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');

const { router: authRouter } = require('./routes/auth');
const { router: internalRouter } = require('./routes/internal');
const { seedSuperAdmin } = require('./lib/seed');

seedSuperAdmin();

const app = express();
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'auth-service' }));

app.use('/auth', authRouter);
app.use('/internal', internalRouter);

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: 'INTERNAL_ERROR', message: err.message || 'Unexpected error' });
});

app.use((req, res) => {
  res.status(404).json({ error: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` });
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`auth-service listening on :${PORT}`);
});
