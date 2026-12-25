import SwiftUI

struct OfflineOutboxSheetView: View {
    @ObservedObject var outbox: OfflineOutboxStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var showClearFailedConfirmation = false

    private let surfaceBackground = Color(red: 0.075, green: 0.106, blue: 0.180)
    private let cardBackground = Color(red: 0.090, green: 0.122, blue: 0.200)
    private let borderColor = Color(red: 0.325, green: 0.267, blue: 0.204)
    private let textPrimary = Color(red: 0.855, green: 0.886, blue: 0.992)
    private let textMuted = Color(red: 0.847, green: 0.765, blue: 0.678)
    private let amberContainer = Color(red: 0.961, green: 0.620, blue: 0.043)
    private let onAmberContainer = Color(red: 0.278, green: 0.165, blue: 0.000)
    private let amberText = Color(red: 1.000, green: 0.757, blue: 0.455)
    private let errorRed = Color(red: 1.000, green: 0.706, blue: 0.671)
    private let errorContainer = Color(red: 0.576, green: 0.000, blue: 0.039)
    private let onErrorContainer = Color(red: 1.000, green: 0.855, blue: 0.839)
    private let infoContainer = Color(red: 0.000, green: 0.635, blue: 0.902)
    private let onInfoContainer = Color(red: 0.000, green: 0.204, blue: 0.306)
    private let greenContainer = Color(red: 0.188, green: 0.784, blue: 0.561)
    private let onGreenContainer = Color(red: 0.000, green: 0.220, blue: 0.141)

    var body: some View {
        VStack(spacing: 0) {
            // Sheet Header
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Offline-Warteschlange (\(outbox.totalCount))")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(textPrimary)
                    Text("Lokal auf diesem Gerät gespeichert · Übersteht Neuladen")
                        .font(.caption)
                        .foregroundStyle(textMuted)
                }
                Spacer()
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(textMuted)
                        .frame(width: 30, height: 30)
                        .background(Color.white.opacity(0.08), in: Circle())
                }
                .accessibilityLabel("Schließen")
            }
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 12)

            // Inline Status Strip
            if outbox.totalCount > 0 {
                Divider().overlay(borderColor.opacity(0.45))
                HStack {
                    Text("\(outbox.failedCount) fehlgeschlagen")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(outbox.failedCount > 0 ? errorRed : textMuted)
                    Spacer()
                    Text("\(outbox.pendingCount) ausstehend")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(amberText)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 9)
                .background(cardBackground.opacity(0.75))
                Divider().overlay(borderColor.opacity(0.45))
            } else {
                Divider().overlay(borderColor.opacity(0.45))
            }

            // Scrollable Chronological Entry List
            if outbox.entries.isEmpty {
                VStack(spacing: 8) {
                    Spacer()
                    Text("Keine ausstehenden Einträge in der lokalen Warteschlange.")
                        .font(.subheadline)
                        .foregroundStyle(textMuted)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 24)
                    Spacer()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVStack(spacing: 12) {
                        ForEach(outbox.entries) { entry in
                            entryCard(for: entry)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                }
            }

            // Undo Banner for soft-deleted single entry
            if let discarded = outbox.pendingDiscard {
                undoBanner(for: discarded)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 10)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }

            // Sticky Footer
            Divider().overlay(borderColor.opacity(0.45))
            VStack(spacing: 8) {
                Button {
                    Task { await outbox.retryAll() }
                } label: {
                    Text(outbox.isFlushing ? "Sende Einträge…" : "Alle jetzt senden")
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(onAmberContainer)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 13)
                        .background(
                            amberContainer.opacity((!outbox.isOnline || outbox.isFlushing || outbox.entries.isEmpty) ? 0.4 : 1.0),
                            in: RoundedRectangle(cornerRadius: 10)
                        )
                }
                .buttonStyle(.plain)
                .disabled(!outbox.isOnline || outbox.isFlushing || outbox.entries.isEmpty)

                if outbox.failedCount > 0 {
                    Button {
                        showClearFailedConfirmation = true
                    } label: {
                        Text("Fehlgeschlagene entfernen")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(textMuted)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 8)
                    }
                    .buttonStyle(.plain)
                    .disabled(outbox.isFlushing)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 20)
            .background(surfaceBackground)
        }
        .animation(.easeOut(duration: 0.2), value: outbox.pendingDiscard?.id)
        .background(surfaceBackground.ignoresSafeArea())
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .preferredColorScheme(.dark)
        .onDisappear {
            outbox.commitPendingDiscard()
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase != .active {
                outbox.commitPendingDiscard()
            }
        }
        .confirmationDialog(
            outbox.failedCount == 1
                ? "1 fehlgeschlagenen Eintrag entfernen?"
                : "\(outbox.failedCount) fehlgeschlagene Einträge entfernen?",
            isPresented: $showClearFailedConfirmation,
            titleVisibility: .visible
        ) {
            Button("Entfernen", role: .destructive) {
                outbox.clearFailed()
            }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text(
                outbox.failedCount == 1
                    ? "Dieser fehlgeschlagene Eintrag wird dauerhaft aus der lokalen Warteschlange entfernt und kann nicht wiederhergestellt werden."
                    : "Alle \(outbox.failedCount) fehlgeschlagenen Einträge werden dauerhaft aus der lokalen Warteschlange entfernt und können nicht wiederhergestellt werden."
            )
        }
    }

    @ViewBuilder
    private func undoBanner(for entry: OutboxEntry) -> some View {
        let message = entry.label.isEmpty
            ? "Eintrag verworfen"
            : "Eintrag verworfen: \(entry.label)"

        HStack(spacing: 10) {
            Image(systemName: "arrow.uturn.backward")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(textMuted)
                .accessibilityHidden(true)

            Text(message)
                .font(.caption.weight(.medium))
                .foregroundStyle(textPrimary)
                .lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)

            Button {
                outbox.undoPendingDiscard()
            } label: {
                Text("Rückgängig")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(onAmberContainer)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(amberContainer, in: Capsule())
            }
            .buttonStyle(.plain)

            Button {
                outbox.commitPendingDiscard()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(textMuted)
                    .frame(width: 28, height: 28)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Meldung schließen")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(cardBackground, in: RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(borderColor.opacity(0.75), lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder
    private func entryCard(for entry: OutboxEntry) -> some View {
        let badge = kindBadge(for: entry)
        let isFailed = entry.status == .failed
        let isSending = entry.status == .sending
        let primaryTitle = formattedTitle(for: entry, fallback: badge.label)
        let secondaryLine = formattedSecondaryLine(for: entry, primaryTitle: primaryTitle)

        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center) {
                Text(badge.label)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(badge.content)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 3)
                    .background(badge.container, in: Capsule())

                Spacer()

                if isFailed {
                    Text("Fehlgeschlagen")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(errorRed)
                } else {
                    Button {
                        outbox.discardWithUndo(id: entry.id)
                    } label: {
                        Image(systemName: "trash")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(textMuted)
                            .padding(6)
                    }
                    .buttonStyle(.plain)
                    .disabled(isSending)
                    .accessibilityLabel("Eintrag verwerfen")
                }
            }

            VStack(alignment: .leading, spacing: 2) {
                Text(primaryTitle)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(textPrimary)
                    .lineLimit(2)
                if !secondaryLine.isEmpty {
                    Text(secondaryLine)
                        .font(.caption)
                        .foregroundStyle(textMuted)
                }
            }

            if isFailed {
                HStack(alignment: .top, spacing: 6) {
                    Image(systemName: "exclamationmark.circle")
                        .font(.caption)
                        .foregroundStyle(errorRed)
                        .padding(.top, 1)
                    Text(entry.lastError?.isEmpty == false ? entry.lastError! : "Eintrag konnte nicht gesendet werden.")
                        .font(.caption)
                        .foregroundStyle(errorRed)
                }

                HStack(spacing: 8) {
                    Button {
                        Task { await outbox.retryEntry(id: entry.id) }
                    } label: {
                        Text("Erneut senden")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(onAmberContainer)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .background(
                                amberContainer.opacity((!outbox.isOnline || outbox.isFlushing) ? 0.4 : 1.0),
                                in: RoundedRectangle(cornerRadius: 8)
                            )
                    }
                    .buttonStyle(.plain)
                    .disabled(!outbox.isOnline || outbox.isFlushing)

                    Button {
                        outbox.discardWithUndo(id: entry.id)
                    } label: {
                        Text("Verwerfen")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(textPrimary)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .background(cardBackground, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(
                                RoundedRectangle(cornerRadius: 8)
                                    .stroke(borderColor, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                }
            } else if isSending {
                HStack(spacing: 6) {
                    ProgressView()
                        .controlSize(.mini)
                        .tint(amberText)
                    Text("Wird gesendet…")
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(amberText)
                }
            } else {
                Text(outbox.isOnline ? "Wartet auf Synchronisierung" : "Wartet auf Verbindung")
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(textMuted)
            }
        }
        .padding(14)
        .background(
            (isFailed ? errorContainer.opacity(0.25) : cardBackground),
            in: RoundedRectangle(cornerRadius: 12)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(isFailed ? errorRed.opacity(0.60) : borderColor.opacity(0.60), lineWidth: 1)
        )
    }

    private func kindBadge(for entry: OutboxEntry) -> (label: String, container: Color, content: Color) {
        let cardType = extractCardType(from: entry.bodyData)
        switch entry.kind {
        case .redCard:
            return ("Rote Karte", errorContainer, onErrorContainer)
        case .card:
            if cardType == "red" {
                return ("Rote Karte", errorContainer, onErrorContainer)
            } else if cardType == "yellow" {
                return ("Gelbe Karte", amberContainer, onAmberContainer)
            }
            return ("Grüne Karte", greenContainer, onGreenContainer)
        case .bulkCard:
            if cardType == "yellow" {
                return ("Gelbe Sammel-Karte", amberContainer, onAmberContainer)
            }
            return ("Grüne Sammel-Karte", greenContainer, onGreenContainer)
        case .timeout:
            return ("Time-Out", amberContainer, onAmberContainer)
        case .cooldown:
            return ("Cool-Down", infoContainer, onInfoContainer)
        case .timeoutResolve:
            return ("Time-Out beenden", greenContainer, onGreenContainer)
        case .timeoutDelete:
            return ("Time-Out löschen", errorContainer, onErrorContainer)
        case .timeoutCheckIn:
            return ("Ankunft bestätigen", infoContainer, onInfoContainer)
        case .timeoutNoShow:
            return ("Nicht erschienen", errorContainer, onErrorContainer)
        case .cardRevoke:
            return ("Karte zurückziehen", errorContainer, onErrorContainer)
        case .bulkCardRevoke:
            return ("Karten zurückziehen", errorContainer, onErrorContainer)
        case .note:
            return ("Notiz", greenContainer, onGreenContainer)
        case .cardNoteEdit:
            return ("Notiz bearbeiten", amberContainer, onAmberContainer)
        case .rating:
            return ("Bewertung", infoContainer, onInfoContainer)
        }
    }

    private func extractCardType(from bodyData: Data?) -> String? {
        guard let bodyData,
              let json = try? JSONSerialization.jsonObject(with: bodyData) as? [String: Any] else {
            return nil
        }
        return json["cardType"] as? String
    }

    private func formattedTitle(for entry: OutboxEntry, fallback: String) -> String {
        if let pupil = entry.pupilName, !pupil.isEmpty {
            if let cls = entry.className, !cls.isEmpty {
                return "\(pupil) · \(cls)"
            }
            return pupil
        }
        return entry.label.isEmpty ? fallback : entry.label
    }

    private func formattedSecondaryLine(for entry: OutboxEntry, primaryTitle: String) -> String {
        var parts: [String] = []
        if let detail = entry.detail, !detail.isEmpty {
            parts.append(detail)
        } else if !entry.label.isEmpty && entry.label != primaryTitle {
            parts.append(entry.label)
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "de_AT")
        formatter.dateFormat = "HH:mm"
        parts.append(formatter.string(from: entry.createdAt))
        return parts.joined(separator: " · ")
    }
}
