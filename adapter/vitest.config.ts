// Own config: without it vitest would walk up and take the player's (jsdom, src/**).
export default { test: { environment: "node", include: ["tests/**/*.test.ts"] } };
