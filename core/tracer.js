export async function iniciarTrace(context) {
  await context.tracing.start({
    screenshots: true,
    snapshots: true,
    sources: false
  });

  return async tracePath => {
    await context.tracing.stop({ path: tracePath });
    return tracePath;
  };
}
