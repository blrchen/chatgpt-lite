import { useChatMessagesContext } from '@/components/chat/chat-session-context'
import { ChatStreamError } from '@/components/chat/chat-stream-error'
import { Message } from '@/components/chat/message'
import { AppButton } from '@/components/common/app-button'
import { isStreamingStatus } from '@/lib/chat-utils'
import type { ChatMessage } from '@/lib/types'
import { Loader2 } from 'lucide-react'

const PENDING_THINKING_MESSAGE: ChatMessage = {
  id: '__pending-thinking__',
  role: 'assistant',
  parts: []
}

export function MessageList(): React.JSX.Element {
  const {
    messages,
    streamStatus,
    streamPhase,
    error,
    hasMoreOlderMessages,
    isLoadingOlderMessages,
    onLoadOlderMessages,
    onDismissError
  } = useChatMessagesContext()
  const isStreaming = isStreamingStatus(streamStatus)
  const lastMessageIndex = messages.length - 1
  const lastAssistantIndex =
    isStreaming && lastMessageIndex >= 0 && messages[lastMessageIndex].role === 'assistant'
      ? lastMessageIndex
      : -1

  return (
    <div className="flex flex-col gap-5">
      {hasMoreOlderMessages && (
        <div className="flex justify-center pb-1">
          <AppButton
            size="sm"
            variant="outline"
            disabled={isLoadingOlderMessages || isStreaming}
            onClick={() => void onLoadOlderMessages()}
            className="text-muted-foreground rounded-lg text-xs"
          >
            {isLoadingOlderMessages ? (
              <>
                <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
                <span>Loading earlier messages…</span>
              </>
            ) : (
              <span>Load earlier messages</span>
            )}
          </AppButton>
        </div>
      )}
      {messages.map((item, index) => {
        const isLastStreaming = isStreaming && index === lastAssistantIndex
        return (
          <div
            key={item.id}
            className="[contain-intrinsic-size:auto_80px] [content-visibility:auto]"
          >
            <Message
              message={item}
              isThinking={isLastStreaming}
              streamPhase={isLastStreaming ? streamPhase : undefined}
            />
          </div>
        )
      })}
      {isStreaming && lastAssistantIndex === -1 && (
        <div key={PENDING_THINKING_MESSAGE.id}>
          <Message message={PENDING_THINKING_MESSAGE} isThinking={true} streamPhase={streamPhase} />
        </div>
      )}
      <ChatStreamError error={error} onDismissError={onDismissError} />
    </div>
  )
}
