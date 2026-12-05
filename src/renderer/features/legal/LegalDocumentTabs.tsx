import type { LegalDocuments } from '../../../shared/ipc'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui'
import { Markdown } from '../chat/Markdown'

export function LegalDocumentTabs({ documents }: { documents: LegalDocuments }) {
  const panel = 'mt-2 h-[clamp(12rem,35dvh,20rem)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-canvas p-4 text-sm leading-relaxed'
  return <Tabs defaultValue="privacy">
    <TabsList aria-label="Legal documents">
      <TabsTrigger type="button" value="privacy" className="min-h-11 sm:min-h-8">Privacy Policy</TabsTrigger>
      <TabsTrigger type="button" value="terms" className="min-h-11 sm:min-h-8">Terms of Use</TabsTrigger>
    </TabsList>
    <TabsContent value="privacy" className={panel}>
      <Markdown text={documents.privacyMarkdown} headingLevel={2} links />
    </TabsContent>
    <TabsContent value="terms" className={panel}>
      <Markdown text={documents.termsMarkdown} headingLevel={2} links />
    </TabsContent>
  </Tabs>
}
