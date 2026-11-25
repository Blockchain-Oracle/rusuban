/** An executor saying, for certain, that nothing happened (the provider refused before acting). */
export class NotRunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotRunError';
  }
}
