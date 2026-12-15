// server/routes/event.js
'use strict';

const express = require('express');
const router = express.Router();
const ev = require('../event-config');

router.get('/', async (req, res) => {
  try {
    res.json({
      path:     '/' + String(process.env.EVENT_CODE || '4821').trim(),
      name:     ev.name,
      shortName: ev.shortName,
      date:     ev.date,
      time:     ev.time,
      venue:    ev.venue,
      email:    ev.email,
      capacity: ev.capacity,
      pricing:  ev.pricing,
      bank:     ev.bank,
      packages: ev.packages,
      workshopCap: ev.workshopCap,
      closedPackages: ev.closedPackages,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
