// @ts-check
// Service area: where the recorded events go (#1007). Connects a router with the policies of
// packages/engine/service/event-policies.js to every event hub of the process, as the service is created; with no hub
// started (most tests, scripts) nothing is routed. A change of workspace keeps it connected.
//   registerEventConsumer(name, consume)   for another area, through ctx: receives each event whose policy names it
//   disconnectEventRouter()                the service's shutdown; a newer service's router stays

const { connectEventRouter, createEventRouter } = require('../../domains/events');
const { ruleFor } = require('../event-policies');

module.exports = () => {
  const router = createEventRouter({ ruleFor });
  return {
    disconnectEventRouter: connectEventRouter(router),
    registerEventConsumer: router.registerConsumer,
  };
};
