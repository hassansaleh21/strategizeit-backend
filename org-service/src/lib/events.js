const { EventEmitter } = require('events');
const { randomUUID } = require('crypto');
const { collection } = require('./store');

const bus = new EventEmitter();
const events = collection('events');

function emit(type, payload) {
  const record = {
    id: randomUUID(),
    type,
    payload,
    createdAt: new Date().toISOString(),
  };
  events.insert(record);
  bus.emit(type, payload);
  // eslint-disable-next-line no-console
  console.log(`[event] ${type}`, JSON.stringify(payload));
  return record;
}

module.exports = { bus, emit };
