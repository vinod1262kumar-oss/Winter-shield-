package com.wintershield.app.offline

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.wintershield.app.auth.AuthRepository
import java.util.concurrent.TimeUnit

class HelpRequestSyncWorker(
    context: Context,
    params: WorkerParameters
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val auth = AuthRepository(applicationContext)
        try {
            auth.restoreSession()
        } catch (_: Exception) {
            return Result.retry()
        }
        val accessToken = auth.readAccessToken()
            ?: return Result.success()
        val repository = HelpRequestRepository(applicationContext)
        return try {
            val synchronized = repository.synchronize(accessToken)
            if (synchronized == 0) Result.success() else Result.success()
        } catch (_: Exception) {
            Result.retry()
        }
    }

    companion object {
        const val name = "wintershield-help-request-sync"

        fun schedule(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val request = PeriodicWorkRequestBuilder<HelpRequestSyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .setBackoffCriteria(
                    BackoffPolicy.EXPONENTIAL,
                    30,
                    TimeUnit.SECONDS
                )
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                name,
                ExistingPeriodicWorkPolicy.UPDATE,
                request
            )
        }
    }
}
