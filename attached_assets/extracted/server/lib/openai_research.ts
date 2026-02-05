import OpenAI from "openai";

const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
});

export async function researchCommusoftAPI(): Promise<string> {
  const response = await openai.chat.completions.create({
    model: "gpt-5.2",
    messages: [
      {
        role: "user",
        content: `You are an API expert. Based on common REST API patterns for field service management software like Commusoft, suggest likely API endpoint structures for accessing:

1. Job parts/materials (we know /customers/{customerId}/jobs/{jobId} works and returns parts)
2. Job skills requirements (we need to find what skill an engineer needs for a job)
3. Stock/inventory locations
4. Parts collection locations for engineers

Known working endpoints:
- /users - list all users
- /users/{id} - single user with skills array
- /diaryevents - calendar events with pagination
- /customers/{id}/jobs/{id} - job details with embedded parts

Known NOT working (404):
- /jobs/{id} - direct job access fails
- /proposals, /estimates, /templates - not available
- /jobparts, /parts - not available at root level

What other nested endpoints should we try? Think about:
- Parent-child resource patterns
- Alternative naming conventions
- Inventory/stock management patterns

Format as a JSON array of endpoint patterns to test with placeholders like {customerId}, {jobId}, etc.`
      }
    ],
    max_completion_tokens: 2000,
  });

  return response.choices[0]?.message?.content || "No response";
}

// Run if called directly
researchCommusoftAPI().then(console.log).catch(console.error);
