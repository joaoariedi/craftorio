// Screenshot view of a run's chat (--view run-chat): a simulated run of --workflow (default
// software-development.yaml), or a copy of a run folder (--run <dir>), opened with openRunChat.

async function open({ js, run, args, pause }) {
  if (!run) throw new Error('no run to show');
  await js(`window.openRunChat({ runId: ${JSON.stringify(run.runId)}, workflow: ${JSON.stringify(run.workflow)} })`);
  if (args?.mode === 'summary-end') {
    await js("switchTab('summary')");
    await pause(950);
    await js("document.querySelector('#run-layout').scrollTop = document.querySelector('#run-layout').scrollHeight");
  }
  if (['artifacts', 'events', 'summary'].includes(args?.mode)) await js(`switchTab(${JSON.stringify(args.mode)})`);
}

module.exports = {
  open,
  run: true,
  modes: ['summary-end', 'summary', 'artifacts', 'events'],
};
