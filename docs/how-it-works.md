# How it works

The gate and recall are the Claude Code mod. Neither runs in Codex or Gemini CLI, where the skill asks the ratify question and nothing checks the write: see [Other hosts](other-hosts.md).

## The gate

The gate watches Claude's `Write` tool. A write is a new record when its path is in a kind's folder, its file name follows the kind's scheme, and the file does not exist yet. Then:

1. The number is checked against the records already there, and the content against the template's sections. A problem refuses the write with a reason.
2. If Claude already asked the ratify question for this record (the `record-decision` skill does), that answer is used. Otherwise the gate asks.
3. **Accept** or **Propose** writes the record with the matching status. **Revise** and **Don't record** refuse the write and tell Claude what you said. Where nobody can answer (`claude -p`), the record is not written.

Edits to existing records pass through. So does any file outside the configured folders.

## Recall

Each prompt you send goes through two steps before Claude sees it:

1. **Word match (free).** Your message is matched against every record's title and text, rarer words counting for more. A record needs a title word in common, or three other words, to be a candidate. When your message is a short follow-up, the end of Claude's last reply is matched too. Most everyday requests ("run the tests", "commit this") match nothing and stop here.
2. **Judge (one small model call, only when there are candidates).** The model reads your message and the candidates and answers which records bear on what you're designing, or that none do.

The records it picks are added to your prompt as context only Claude reads: reference, title, status, path, and the opening of each record's Context. Each record goes in once per conversation; later prompts that touch it again just say it's still in play. The row above the prompt lists what was found. Click a reference to open it in the [`/records` pane](records-pane.md), or ✕ to clear the row.

The judge adds a moment before Claude starts on prompts that reach it, and a status line says so while it runs. If the call fails or times out (8 seconds), the prompt goes ahead without recall. It runs for prompts you type, send from your phone, or send through an SDK host, and not for prompts other plugins submit.

Recall is set up under `recall` in the config file: see [Recall fields](configuration.md#recall-fields).

## Limits

- The gate sees records Claude writes with the `Write` tool. A record created another way, such as a shell command, is not checked.
- Two sessions writing records at the same moment can both pick the same next number; the second write is then refused as taken, and Claude renumbers it.
- Recall matches words, then asks a model. It can miss a record that uses different words for the same idea, and it costs one small model call on prompts that share words with a record.
- The `search` and `new` tools need Node 22.18 or later on the `PATH` the host starts with. Without it the gate, recall, and pane still work, and the skill finds the records folder and the next number itself.
- `/records` shows at most 200 rows at a time; narrow the search for more. A section longer than about 9,500 characters is cut short in the pane.
