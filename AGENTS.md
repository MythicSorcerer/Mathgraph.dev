Use brainstorming as needed, though it is optional as we are in a time crunch

# 🤖 Multi-Agent System Architecture

This project leverages a highly decoupled, state-driven Multi-Agent architecture implemented in **TypeScript**. AI powered by the **Featherless AI** serverless engine running the **Qwen 3.6 27B** open-weight foundation model.

---

## 🚀 Engine & Model Stack

By targeting the OpenAI-compatible endpoint provided by Featherless, our TypeScript runtime bypasses complex infrastructure, allowing local agents to tap into enterprise-grade performance dynamically.

* **Inference Provider:** [Featherless AI](https://featherless.ai) (Serverless Open-Source Infrastructure)
* **Engine Core:** OpenAI-compatible REST SDK (`@google/generative-ai` or standard `openai` library bindings)
* **Foundation Model:** `Qwen/Qwen3.6-27B` (Optimized for complex multi-step reasoning and precise JSON schema tool-calling)

---

DO NOT forget open tags resulting in things like 
</invoke>
</minimax:tool_call>

Showing up as plain text

This also risks bluring the separation between thinking and statements by leaving 

</think>

tags everywhere