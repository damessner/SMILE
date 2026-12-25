package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val DefaultErrorRed = Color(0xFFF87171)

@Composable
fun SmileInlineErrorBanner(
    message: String,
    modifier: Modifier = Modifier,
    onRetry: (() -> Unit)? = null,
    retryLabel: String = "Erneut versuchen",
    retryEnabled: Boolean = true,
    containerColor: Color = DefaultErrorRed.copy(alpha = 0.12f),
    borderColor: Color? = DefaultErrorRed.copy(alpha = 0.35f),
    contentColor: Color = DefaultErrorRed,
    actionColor: Color = Color.White,
) {
    val shape = RoundedCornerShape(10.dp)
    val baseModifier = modifier
        .fillMaxWidth()
        .clip(shape)
        .background(containerColor)
        .let { if (borderColor != null) it.border(1.dp, borderColor, shape) else it }
        .padding(horizontal = 12.dp, vertical = 10.dp)

    Row(
        modifier = baseModifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(
            imageVector = Icons.Default.Warning,
            contentDescription = null,
            tint = contentColor,
            modifier = Modifier.size(18.dp),
        )
        Text(
            text = message,
            color = contentColor,
            fontSize = 12.sp,
            modifier = Modifier.weight(1f),
        )
        if (onRetry != null) {
            TextButton(
                onClick = onRetry,
                enabled = retryEnabled,
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
            ) {
                Text(
                    text = retryLabel,
                    color = actionColor,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
    }
}

@Composable
fun SmileErrorStateView(
    title: String,
    message: String,
    modifier: Modifier = Modifier,
    onRetry: (() -> Unit)? = null,
    retryLabel: String = "Erneut versuchen",
    retryEnabled: Boolean = true,
    iconTint: Color = DefaultErrorRed,
    titleColor: Color = Color.White,
    messageColor: Color = Color.White.copy(alpha = 0.7f),
    buttonContainerColor: Color = Color(0xFF3B82F6),
    buttonContentColor: Color = Color.White,
    scrollable: Boolean = false,
) {
    val boxModifier = modifier
        .fillMaxSize()
        .let { if (scrollable) it.verticalScroll(rememberScrollState()) else it }
        .padding(24.dp)

    Box(
        modifier = boxModifier,
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(
                imageVector = Icons.Default.Warning,
                contentDescription = null,
                tint = iconTint,
                modifier = Modifier.size(40.dp),
            )
            Text(
                text = title,
                color = titleColor,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
            )
            Text(
                text = message,
                color = messageColor,
                fontSize = 13.sp,
                textAlign = TextAlign.Center,
            )
            if (onRetry != null) {
                Spacer(Modifier.height(4.dp))
                Button(
                    onClick = onRetry,
                    enabled = retryEnabled,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = buttonContainerColor,
                        contentColor = buttonContentColor,
                    ),
                ) {
                    Text(
                        text = retryLabel,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.sp,
                    )
                }
            }
        }
    }
}

@Composable
fun SmileEmptyStateView(
    icon: ImageVector,
    title: String,
    description: String,
    modifier: Modifier = Modifier,
    iconTint: Color = Color.White.copy(alpha = 0.4f),
    titleColor: Color = Color.White,
    descriptionColor: Color = Color.White.copy(alpha = 0.6f),
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
    scrollable: Boolean = false,
) {
    val boxModifier = modifier
        .fillMaxSize()
        .let { if (scrollable) it.verticalScroll(rememberScrollState()) else it }
        .padding(24.dp)

    Box(
        modifier = boxModifier,
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = iconTint,
                modifier = Modifier.size(40.dp),
            )
            Text(
                text = title,
                color = titleColor,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
            )
            Text(
                text = description,
                color = descriptionColor,
                fontSize = 13.sp,
                textAlign = TextAlign.Center,
            )
            if (actionLabel != null && onAction != null) {
                Spacer(Modifier.height(4.dp))
                OutlinedButton(onClick = onAction) {
                    Text(
                        text = actionLabel,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}
