interface WebEnv {
  ASSETS: {
    fetch(input: Request): Promise<Response>;
  };
}

export default {
  async fetch(request: Request, env: WebEnv): Promise<Response> {
    return env.ASSETS.fetch(request);
  },
};
