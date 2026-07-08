require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');

const { router: organizationsRouter } = require('./routes/organizations');
const { router: usersRouter } = require('./routes/users');
const { router: groupsRouter } = require('./routes/groups');
const { router: rolesRouter } = require('./routes/roles');
const { router: internalRouter } = require('./routes/internal');

const app = express();
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'org-service' }));

app.use('/organizations', organizationsRouter);
app.use('/users', usersRouter);
app.use('/groups', groupsRouter);
app.use('/roles', rolesRouter);
app.use('/internal', internalRouter);

// Global error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: 'INTERNAL_ERROR', message: err.message || 'Unexpected error' });
});

app.use((req, res) => {
  res.status(404).json({ error: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` });
});

const PORT = process.env.PORT || 3002;
app.listen(PORT, () => {
  console.log(`org-service listening on :${PORT}`);
});
