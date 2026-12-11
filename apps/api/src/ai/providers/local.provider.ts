import { AiProvider, PlanInput } from '../ai.types';
import { planLocally } from '../planning/local-planner';

/** Deterministic rule-based planner. Honest: it parses a fixed set of phrasings, it is not an LLM. */
export class LocalAiProvider implements AiProvider {
  readonly name = 'local';

  async planEdits(input: PlanInput): Promise<unknown> {
    return planLocally(input);
  }
}
