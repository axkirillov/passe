import { connect, launch } from '../src/client.js';

process.once('message', async runs => {
  try {
    await Promise.all(runs.map(async ({ id, spec }) => {
      await launch(id, spec);
      const client = await connect(id);
      await client.request('attach', { control: true });
    }));
    process.send('attached');
  } catch (error) { process.send(error.message); }
});
