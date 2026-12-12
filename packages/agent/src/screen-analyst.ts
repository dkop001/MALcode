import type { VisionMessage, ImageInput, VisionModel } from '@copilot/model';

/**
 * ScreenAnalyst — answers questions about the user's screen using a vision model.
 *
 * Takes a base64 PNG screenshot + user question, routes to a vision-capable
 * model (cloud VLM or local GGUF + mmproj), and returns the answer.
 *
 * Read-only: never triggers input, file, or shell actions.
 */
export class ScreenAnalyst {
  private model: VisionModel;

  constructor(model: VisionModel) {
    this.model = model;
  }

  /**
   * Ask a question about a screenshot.
   * @param screenshotBase64 base64 PNG (no data URI prefix)
   * @param question user's question about the screen
   * @param mimeType image MIME type (default image/png)
   */
  async askAboutScreen(
    screenshotBase64: string,
    question: string,
    mimeType = 'image/png',
  ): Promise<string> {
    const image: ImageInput = { data: screenshotBase64, mimeType };

    const messages: VisionMessage[] = [
      {
        role: 'system',
        text:
          'You are ScreenAnalyst, a vision assistant that answers questions about the user\'s screen. ' +
          'Describe what you see accurately and concisely. If the user asks about a specific element, ' +
          'reference it by its visible text or position. Do not claim to see things that are not visible. ' +
          'If the image is unclear, say so.',
      },
      {
        role: 'user',
        text: question,
        images: [image],
      },
    ];

    const response = await this.model.generate(messages);
    return response.text;
  }

  getModelId(): string {
    return this.model.id;
  }

  getModelKind(): 'cloud' | 'local' {
    return this.model.kind;
  }
}
