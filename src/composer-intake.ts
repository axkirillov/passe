type Frame = { readonly url: string };
type Contents = { readonly mainFrame: Frame };
type Submission = { readonly sender: Contents; readonly senderFrame: Frame | null };

export class ComposerIntake {
  private card?: { contents: Contents; url: string; intake: "task-window" | "inbox-window" };

  open(contents: Contents, url: string, mode: "task" | "inbox"): void {
    this.card = { contents, url, intake: mode === "task" ? "task-window" : "inbox-window" };
  }

  close(): void {
    this.card = undefined;
  }

  submission(event: Submission) {
    const card = this.card;
    const frame = event.senderFrame;
    if (!card || !frame || event.sender !== card.contents || frame !== card.contents.mainFrame || frame.url !== card.url) return undefined;
    return {
      intake: card.intake,
      current: () => this.card === card && event.senderFrame === frame && frame === card.contents.mainFrame && frame.url === card.url,
    };
  }
}
