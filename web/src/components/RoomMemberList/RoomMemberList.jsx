export default function RoomMemberList({ members, currentUserId, hostId }) {
  return (
    <div className="bg-dark-800 rounded-xl border border-dark-700 overflow-hidden">
      <div className="px-4 py-3 border-b border-dark-700">
        <h3 className="text-sm font-medium">在线成员 ({members.filter(m => m.is_online).length})</h3>
      </div>
      <div className="p-2 space-y-1 max-h-48 overflow-y-auto">
        {members.map((member, idx) => (
          <div
            key={`${member.user_id}-${idx}`}
            className={`flex items-center gap-2 px-3 py-2 rounded-lg ${
              member.user_id === currentUserId ? 'bg-dark-700/50' : ''
            }`}
          >
            <div className="relative">
              <div className="w-8 h-8 bg-dark-600 rounded-full flex items-center justify-center text-xs font-medium text-white">
                {member.username?.charAt(0)?.toUpperCase() || '?'}
              </div>
              {member.is_online && (
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-green-500 rounded-full border-2 border-dark-800" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm truncate">
                {member.username}
                {member.user_id === currentUserId && (
                  <span className="text-xs text-gray-500 ml-1">(我)</span>
                )}
              </div>
            </div>
            {member.role === 'host' && (
              <span className="text-[10px] bg-yellow-500/20 text-yellow-400 px-1.5 py-0.5 rounded">房主</span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
