---
summary: The questions behind senior backend interviews, and the lessons that answer them.
---

Senior backend interviews keep coming back to these questions:

- What happens **when two things run at once**?
- What happens **when something fails halfway**?
- What do you do **when you don't know whether something happened**?
- What happens **when the same request arrives twice**?
- I used a transaction: **what can other transactions running at the same time still see, or break**?

This guide teaches the topics behind those questions:

1. [Atomicity](lesson:atomicity): a step nobody can get into the middle of.
2. [Distributed locks](lesson:distributed-locks): making processes on different machines take turns.
3. [Timeouts](lesson:timeouts): "I stopped waiting" is not "it didn't happen".
4. [Idempotency and retries](lesson:idempotency-and-retries): the same request twice must cause one effect.
5. [Transaction isolation](lesson:transaction-isolation): a transaction protects less than you think while others run beside it.

**Each of these lessons is built around a bug that can appear in real code.** You see how it happens, why the code looked right, and how to fix it.

**The setting is always a distributed system,** as in a system design interview: many copies of each service running at once on different machines, a database that is itself several machines (a primary and its copies), and other services and providers reached over the network. Any step can interleave with another machine's steps, and any machine or network link can fail on its own.

**How each concept is covered:**

| Part | What it gives you |
|---|---|
| **The idea** | What the concept is and why it exists, with everyday examples |
| **What goes wrong** | The failure, step by step on a timeline |
| **How it's solved** | The mechanisms, how each works, and what each does and doesn't guarantee |
| **Choosing** | Which tool to reach for first |
| **Real code example** | The concept as seen in a real module |
| **Traps, interview, check yourself** | What people get wrong, how to say it, and questions to test yourself |
| **Practice this** | The exercises that train it |

Commands are explained in the [MongoDB](lesson:mongodb) and [Redis](lesson:redis) lessons.
