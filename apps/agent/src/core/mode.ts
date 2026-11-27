/**
 * Rusuban Cloud: this agent may be one workspace process the hub runs for a visitor (a 24-hour
 * trial, or a kept agent), not someone's own agent on their own Sprite. A workspace shares the
 * Cloud Sprite's connectors with every other workspace, so anything that would reach shared
 * state (the AgentMail inboxes, the Pinecone namespaces) is switched off here, and mail arrives
 * from the hub instead.
 */
export const isCloud = (): boolean => process.env.MODE === 'cloud';
