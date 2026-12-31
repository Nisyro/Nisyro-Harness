export class ProgramOutput {
  private size = 0;
  constructor(private readonly resultSteps?: readonly number[]) {}
  include(index: number, action: string, result: unknown, verified = false) {
    if (result === undefined)
      return this.resultSteps && !this.resultSteps.includes(index) ? {} : { untrusted: result };
    const length = JSON.stringify(result).length;
    if (this.resultSteps && !this.resultSteps.includes(index) && action !== 'screenshot')
      return { omittedChars: length, ...(verified ? { verified: true as const } : {}) };
    if (this.size + length > 32000)
      throw new Error(
        'Result limit exceeded. Split the remaining reads into smaller pages or select fewer resultSteps.',
      );
    this.size += length;
    return { untrusted: result };
  }
}
