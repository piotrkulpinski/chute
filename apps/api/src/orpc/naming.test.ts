import { it } from "bun:test"
import { expectRouterNaming } from "@underpin/orpc"
import { appRouter } from "./router"

it("follows the API naming convention", () => {
  expectRouterNaming(
    { appRouter },
    {
      verbs: {
        copy: "Moves a list from another tool with each address's status and signup time, which `import` does not take.",
        extend:
          "Raises a sent broadcast's warm-up cap and approves it again for the next cohort. No shared verb means that.",
      },
      // A workspace has one overview.
      singletons: ["overview"],
      exceptions: {
        "emails.send":
          "`@underpin/email` posts every send to `POST /emails`, so the path waits for a release of it.",
        "contacts.bulkUpsert":
          "Its convention name, `upsertContacts`, maps to `contacts.upsert`, which the single upsert holds.",
        "broadcasts.sendTest":
          "A path ending in `/send` would read as sending the broadcast. This sends test copies to at most 5 addresses.",
      },
    },
  )
})
