export async function discardResponseBody(response: Response): Promise<void> {
  try {
    await response.text();
  } catch {
    return;
  }
}

export async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error('Revenium API returned a reply that is not valid JSON');
    }
    throw error;
  }
}
