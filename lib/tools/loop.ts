export interface ModelToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export async function runToolLoop(options: {
  step: () => Promise<{ content: string; toolCalls: ModelToolCall[] }>;
  execute: (call: ModelToolCall) => Promise<unknown>;
  maxSteps?: number;
}): Promise<{ content: string; executed: string[] }> {
  const maxSteps = options.maxSteps ?? 4;
  const executed: string[] = [];
  let content = "";
  for (let step = 0; step < maxSteps; step += 1) {
    const turn = await options.step();
    content = turn.content;
    if (!turn.toolCalls.length) break;
    for (const call of turn.toolCalls) {
      await options.execute(call);
      executed.push(call.name);
    }
  }
  return { content, executed };
}
