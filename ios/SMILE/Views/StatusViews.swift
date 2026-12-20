import SwiftUI

struct SmileInlineErrorBanner: View {
    let message: String
    var retryLabel: String = "Erneut versuchen"
    var isRetryDisabled: Bool = false
    var onRetry: (() -> Void)? = nil
    var containerColor: Color = Color.red.opacity(0.16)
    var borderColor: Color = Color.red.opacity(0.45)
    var contentColor: Color = Color(red: 0.97, green: 0.44, blue: 0.44)
    var actionColor: Color = .white

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(contentColor)
            Text(message)
                .font(.caption)
                .foregroundStyle(contentColor)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let onRetry {
                Button(retryLabel) {
                    onRetry()
                }
                .font(.caption.weight(.bold))
                .foregroundStyle(actionColor)
                .disabled(isRetryDisabled)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(containerColor, in: RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(borderColor, lineWidth: 1)
        )
    }
}

struct SmileErrorStateView: View {
    let title: String
    let message: String
    var retryLabel: String = "Erneut versuchen"
    var isRetryDisabled: Bool = false
    var onRetry: (() -> Void)? = nil
    var iconColor: Color = Color(red: 0.97, green: 0.44, blue: 0.44)
    var titleColor: Color = .white
    var messageColor: Color = .secondary
    var buttonTint: Color = .blue

    var body: some View {
        VStack(spacing: 12) {
            Spacer()
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 38))
                .foregroundStyle(iconColor)
            Text(title)
                .font(.headline)
                .foregroundStyle(titleColor)
                .multilineTextAlignment(.center)
            Text(message)
                .font(.subheadline)
                .foregroundStyle(messageColor)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 24)
            if let onRetry {
                Button {
                    onRetry()
                } label: {
                    Text(retryLabel)
                        .font(.subheadline.weight(.semibold))
                }
                .buttonStyle(.borderedProminent)
                .tint(buttonTint)
                .disabled(isRetryDisabled)
                .padding(.top, 4)
            }
            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct SmileEmptyStateView: View {
    let systemImage: String
    let title: String
    let description: String
    var iconColor: Color = .secondary
    var titleColor: Color = .white
    var descriptionColor: Color = .secondary
    var actionLabel: String? = nil
    var onAction: (() -> Void)? = nil

    var body: some View {
        VStack(spacing: 10) {
            Spacer()
            Image(systemName: systemImage)
                .font(.system(size: 38))
                .foregroundStyle(iconColor)
            Text(title)
                .font(.headline)
                .foregroundStyle(titleColor)
                .multilineTextAlignment(.center)
            Text(description)
                .font(.subheadline)
                .foregroundStyle(descriptionColor)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 24)
            if let actionLabel, let onAction {
                Button {
                    onAction()
                } label: {
                    Text(actionLabel)
                        .font(.subheadline.weight(.semibold))
                }
                .buttonStyle(.bordered)
                .tint(.orange)
                .padding(.top, 4)
            }
            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
