/**
 * A minimal Socket.IO client over HTTP long-polling, enough to check what a
 * connected device really receives without adding a client dependency.
 */
export class PollingSocket {
  readonly events: Array<[name: string, payload: unknown]> = [];
  private closed = false;

  /** True once either side has ended the connection. */
  get isClosed(): boolean {
    return this.closed;
  }

  private constructor(
    private readonly url: string,
    private readonly namespace: string,
  ) {}

  /** Rejects when the server refuses the token. */
  static async connect(
    baseUrl: string,
    namespace: string,
    token: string,
  ): Promise<PollingSocket> {
    const handshake = `${baseUrl}/socket.io/?EIO=4&transport=polling`;
    const opened = await (await fetch(handshake)).text();
    const { sid } = JSON.parse(opened.slice(1)) as { sid: string };

    const socket = new PollingSocket(`${handshake}&sid=${sid}`, namespace);
    await socket.send(`40${namespace},${JSON.stringify({ token })}`);
    const [answer] = await socket.receive();
    if (!answer?.startsWith(`40${namespace},`)) {
      throw new Error(`Connection refused: ${answer}`);
    }
    void socket.listen();
    return socket;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.send('1').catch(() => undefined);
  }

  private async listen(): Promise<void> {
    const prefix = `42${this.namespace},`;
    while (!this.closed) {
      let packets: string[];
      try {
        packets = await this.receive();
      } catch {
        this.closed = true;
        return;
      }
      for (const packet of packets) {
        if (packet === '2') await this.send('3');
        if (packet === '1') {
          this.closed = true;
          return;
        }
        if (packet.startsWith(prefix)) {
          this.events.push(JSON.parse(packet.slice(prefix.length)));
        }
      }
    }
  }

  private async send(packet: string): Promise<void> {
    await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      body: packet,
    });
  }

  private async receive(): Promise<string[]> {
    const response = await fetch(this.url);
    if (!response.ok) throw new Error(`Polling failed: ${response.status}`);
    return (await response.text()).split('\x1e');
  }
}
