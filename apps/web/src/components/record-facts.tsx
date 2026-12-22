import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { DetailRow } from "@underpin/ui/detail-row"
import type { FactsCardProps } from "@underpin/ui/facts-card"

/** Only the identifier inside CopyFact should truncate. Its button extends beyond the value. */
export function RecordFacts({ title, description, actions, facts = [] }: FactsCardProps) {
  return (
    <Card className="min-w-0">
      <CardHeader size="panel" title={title} description={description} actions={actions} />
      {facts.length > 0 && (
        <CardPanel
          render={<dl />}
          className="flex flex-col gap-2 py-3 text-xs pointer-coarse:gap-0"
        >
          {facts.map(([label, value], index) => (
            <DetailRow
              key={index}
              density="compact"
              label={label}
              className="min-h-6 items-center py-0 pointer-coarse:min-h-10 [&>dt]:max-w-[45%] [&>dt]:wrap-anywhere"
              valueClassName="flex items-center justify-end overflow-visible text-end whitespace-normal wrap-anywhere"
            >
              {value ?? "–"}
            </DetailRow>
          ))}
        </CardPanel>
      )}
    </Card>
  )
}
