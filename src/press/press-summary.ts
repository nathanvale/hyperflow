type ProgramSummary = {
  readonly program: string | null;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMilliseconds: number | null;
  readonly stderr: string;
};

export type PressSummary = {
  readonly file: string;
  readonly time: string;
  readonly command: string | null;
  readonly slot: string | null;
  readonly frontmost: string | null;
  readonly steps: readonly string[];
  readonly programs: readonly ProgramSummary[];
  readonly causeCode: string | null;
  readonly message: string | null;
  readonly durationMilliseconds: number | null;
};

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Reflect.get(value, key)
    : undefined;
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function whole(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function lines(content: string): readonly unknown[] {
  return content
    .split("\n")
    .filter((line) => line.length > 0)
    .flatMap((line) => {
      try {
        const parsed: unknown = JSON.parse(line);
        return [parsed];
      } catch (error) {
        if (error instanceof SyntaxError) return [];
        throw error;
      }
    });
}

function programOf(facts: unknown): ProgramSummary {
  return {
    program: text(field(facts, "program")),
    exitCode: whole(field(facts, "exitCode")),
    timedOut: field(facts, "timedOut") === true,
    durationMilliseconds: whole(field(facts, "durationMilliseconds")),
    stderr: text(field(facts, "stderr")) ?? "",
  };
}

function stepsOf(facts: unknown): readonly string[] {
  const steps: unknown = field(facts, "steps");
  if (!Array.isArray(steps)) return [];
  const names: string[] = [];
  for (const step of steps) if (typeof step === "string") names.push(step);
  return names;
}

export function pressSummary(
  file: string,
  content: string,
): PressSummary | undefined {
  const records = lines(content);
  const started = records.find(
    (item) => field(item, "event") === "press.start",
  );
  if (started === undefined) return undefined;
  const factsOf = (event: string) =>
    field(
      records.find((item) => field(item, "event") === event),
      "facts",
    );
  const finished = factsOf("press.result");
  const planned = factsOf("press.plan");
  return {
    file,
    time: text(field(started, "time")) ?? "",
    command: text(field(factsOf("press.start"), "command")),
    slot: text(field(factsOf("press.start"), "slot")),
    frontmost: text(field(planned, "frontmost")),
    steps: stepsOf(planned),
    programs: records
      .filter((item) => field(item, "event") === "press.program")
      .map((item) => programOf(field(item, "facts"))),
    causeCode: text(field(finished, "causeCode")),
    message: text(field(finished, "message")),
    durationMilliseconds: whole(field(finished, "durationMilliseconds")),
  };
}
