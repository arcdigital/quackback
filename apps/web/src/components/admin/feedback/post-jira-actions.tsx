import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from 'sonner'
import { toastError } from '@/lib/client/error-notice'
import type { PostId } from '@quackback/ids'
import { getPostJiraPanelFn, postJiraActionFn } from '@/lib/server/functions/post-jira'
import { externalLinksKeys } from '@/lib/client/hooks/use-post-external-links-query'

function pending(state: string | null | undefined) {
  return state === 'queued' || state === 'running' || state === 'retry_wait'
}

export function PostJiraActions({ postId }: { postId: PostId }) {
  const [reference, setReference] = useState('')
  const queryClient = useQueryClient()
  const queryKey = ['post-jira', postId]
  const { data: panel } = useQuery({
    queryKey,
    queryFn: () => getPostJiraPanelFn({ data: { id: postId } }),
    refetchInterval: (query) => (pending(query.state.data?.state) ? 2500 : false),
  })
  const action = useMutation({
    mutationFn: (data: Parameters<typeof postJiraActionFn>[0]['data']) =>
      postJiraActionFn({ data }),
    onSuccess: async (state) => {
      if (state === 'linked') setReference('')
      if (state === 'linked' || state === 'unlinked') toast.success('Jira issue ' + state)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: externalLinksKeys.byPost(postId) }),
      ])
    },
    onError: (error) => toastError(error, 'Could not update the Jira issue link'),
  })
  if (!panel || (!panel.available && !panel.links.length)) return null
  return (
    <section aria-label="Jira issues" className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">Jira issues</span>
        {panel.available && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={action.isPending || pending(panel.state) || panel.state === 'succeeded'}
            onClick={() => action.mutate({ action: 'create', id: postId })}
          >
            {pending(panel.state)
              ? 'Creating Jira issue…'
              : panel.state === 'succeeded'
                ? 'Jira issue created'
                : 'Create Jira issue'}
          </Button>
        )}
      </div>
      {panel.state && !pending(panel.state) && panel.state !== 'succeeded' && (
        <p className="text-sm">
          Creation status: {panel.state}. See Sync history in Jira settings.
        </p>
      )}
      {panel.links.map((link) => (
        <div key={link.id} className="flex items-center gap-2 text-sm">
          {link.externalUrl && /^https?:\/\//i.test(link.externalUrl) ? (
            <a href={link.externalUrl} target="_blank" rel="noreferrer" className="underline">
              {link.externalId}
            </a>
          ) : (
            link.externalId
          )}
          <span className="text-muted-foreground">
            {link.syncEnabled ? 'Status sync on' : 'Reference'}
          </span>
          {panel.available && link.canVerify && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={action.isPending}
              onClick={() =>
                action.mutate({ action: 'link', id: postId, issueRef: link.externalUrl! })
              }
            >
              Verify link
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={'Unlink ' + link.externalId}
            disabled={action.isPending}
            onClick={() => action.mutate({ action: 'unlink', id: postId, linkId: link.id })}
          >
            Unlink
          </Button>
        </div>
      ))}
      {panel.available && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (reference.trim())
              action.mutate({ action: 'link', id: postId, issueRef: reference.trim() })
          }}
        >
          <Input
            aria-label="Jira issue key or URL"
            placeholder="Jira issue key or URL"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
          <Button
            size="sm"
            type="submit"
            variant="outline"
            disabled={!reference.trim() || action.isPending}
          >
            Link issue
          </Button>
        </form>
      )}
    </section>
  )
}
