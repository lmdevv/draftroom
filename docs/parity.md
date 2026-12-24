# How to measure parity

[The inventory](parity.json) is a working list of scenarios to investigate. It includes candidate workflows that still need to be confirmed against Paper. Update the target as reference behavior becomes clearer. Document corrections and add missing cases.

## Version one

Version one targets individual design work. Keep themes, design tokens, desktop tools and single-user MCP workflows in scope. Defer team workspaces and collaboration, including shared editing, presence, sharing permissions, invitations and comment threads in the editor and MCP. The inventory marks the collaboration area and `mcp.comment-threads` for after version one. They remain open in the full parity check.

## Evidence

Run `pnpm parity` for current counts. The [checker](../scripts/check-parity.ts) validates IDs, area coverage, required fields and evidence paths. Run `pnpm check` to execute the product tests.

| State       | Required evidence                                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| open        | The workflow still needs implementation or test coverage. Leave both paths empty.                                                             |
| implemented | A passing product test covers the workflow. Link the test in `evidence.productTest`.                                                          |
| verified    | A separate comparison documents the same workflow in Paper and Draftroom. Link it in `evidence.parityComparison` and retain the product test. |

For comparisons, record the date, reference version or environment, original fixture, actions, expected and observed outcomes and any material differences. Record unresolved differences as open work. Exclude proprietary source, design assets and account data.

Before claiming completion, audit the inventory against real workflows for omissions. Save a separate gap report and set `manualReview` to completed with a reviewer, review date (YYYY-MM-DD), notes and report path. An autonomous reviewer can perform this audit when it has access to the reference. Reopen the review if new gaps appear.

`pnpm parity --complete` fails until every scenario is verified and the review is recorded. The checker verifies the structure of the evidence. A reviewer must still inspect its contents.
