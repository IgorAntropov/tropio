export function outboxProducer(kafka) {
  let client;

  async function disconnect() {
    const previous = client;
    client = undefined;
    await previous?.disconnect();
  }

  return {
    disconnect,
    async send(request) {
      try {
        if (!client) {
          client = kafka.producer({
            idempotent: true,
            maxInFlightRequests: 1,
            allowAutoTopicCreation: false,
            retry: { retries: 5 },
          });
          await client.connect();
        }
        return await client.send(request);
      }
      catch (error) {
        await disconnect();
        throw error;
      }
    },
  };
}
