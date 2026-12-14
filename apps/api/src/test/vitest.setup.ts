// Integration suites create several Nest application instances against shared
// Docker services. Disable background consumers and HTTP throttling only in
// this test process; dedicated unit tests still exercise both behaviours.
process.env.RATE_LIMIT_DISABLED = 'true';
process.env.EMERGENCY_OUTBOX_DISPATCHER_ENABLED = 'false';
