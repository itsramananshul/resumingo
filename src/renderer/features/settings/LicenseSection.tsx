import { author } from '../../../../package.json'
import courierMascot from '../../../../docs/branding/round4/logos/png/01-resumingo-courier.png'
import { Button, Card, Spinner } from '../../components/ui'
import { useIpcQuery } from '../../lib/api'
import { Markdown } from '../chat/Markdown'
import { LegalDocumentTabs } from '../legal/LegalDocumentTabs'

function LegalSection() {
  const { data, error, loading, refetch } = useIpcQuery('app:legal')
  return <Card className="space-y-3 p-4 sm:p-5">
    {loading ? <p role="status" className="flex items-center gap-2 text-sm text-muted"><Spinner /> Loading Privacy Policy and Terms…</p>
      : data ? <LegalDocumentTabs documents={data} />
      : <>
        <p role="alert" className="break-words text-sm text-bad">{error || 'The Privacy Policy and Terms could not be loaded.'}</p>
        <Button variant="outline" onClick={refetch}>Retry</Button>
      </>}
  </Card>
}

export function LicenseSection() {
  const { data, error, loading, refetch } = useIpcQuery('app:about')
  if (loading) return <p role="status" className="flex items-center gap-2 text-sm text-muted"><Spinner /> Loading license…</p>
  if (!data) return <div className="space-y-2">
    <p role="alert" className="break-words text-sm text-bad">{error || 'The license could not be loaded.'}</p>
    <Button variant="outline" onClick={refetch}>Retry</Button>
  </div>

  return <div className="space-y-4">
    <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex items-center gap-4">
        <img src={courierMascot} alt="" width={56} height={56} className="size-14 shrink-0" />
        <div>
          <h2 className="text-xl font-semibold tracking-tight">About <span translate="no">{data.name}</span></h2>
          <p className="text-sm text-muted">Version {data.version}</p>
          <p className="text-sm text-muted">Copyright (c) 2026 {author}</p>
        </div>
      </div>
      <p className="max-w-2xl text-sm">Free for personal, student, research and other non commercial use, including tailoring your own resume for paid jobs. Companies and paid services need a commercial license. Each version becomes Apache 2.0 licensed on the change date.</p>
    </Card>
    <Card className="space-y-3 p-4 sm:p-5">
      <h2 id="license-text-heading" className="font-semibold">License text</h2>
      <pre tabIndex={0} role="region" aria-labelledby="license-text-heading"
        className="max-h-64 overflow-auto overscroll-contain whitespace-pre-wrap break-words rounded-md border border-border bg-canvas p-3 font-mono text-xs leading-relaxed">{data.licenseText}</pre>
    </Card>
    <Card className="p-4 text-sm sm:p-5">
      <Markdown text={data.commercialMarkdown} headingLevel={2} />
    </Card>
    <LegalSection />
    <Card className="space-y-3 p-4 sm:p-5">
      <h2 id="third-party-heading" className="font-semibold">Third-party notices</h2>
      <div className="overflow-x-auto">
        <table aria-labelledby="third-party-heading" className="w-full text-left text-sm">
          <thead className="text-muted"><tr>
            <th scope="col" className="py-2 pr-4 font-medium">Dependency</th>
            <th scope="col" className="py-2 pr-4 font-medium">Version</th>
            <th scope="col" className="py-2 font-medium">License</th>
          </tr></thead>
          <tbody className="divide-y divide-border border-t border-border">
            {data.thirdParty.map(({ name, version, license }) => <tr key={name}>
              <th scope="row" className="py-2 pr-4 font-medium" translate="no">{name}</th>
              <td className="py-2 pr-4 font-mono text-xs">{version}</td>
              <td className="py-2">{license}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </Card>
  </div>
}
