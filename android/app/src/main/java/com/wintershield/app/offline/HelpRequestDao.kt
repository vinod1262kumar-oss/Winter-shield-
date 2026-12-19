package com.wintershield.app.offline

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Update
import kotlinx.coroutines.flow.Flow

@Dao
interface HelpRequestDao {
    @Query("SELECT * FROM help_requests ORDER BY createdAt DESC")
    fun observeRequests(): Flow<List<HelpRequestEntity>>

    @Query("SELECT * FROM help_request_outbox ORDER BY createdAtEpochSeconds DESC")
    fun observeOutbox(): Flow<List<HelpRequestOutboxEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertRequests(requests: List<HelpRequestEntity>)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertOutbox(item: HelpRequestOutboxEntity)

    @Update
    suspend fun updateOutbox(item: HelpRequestOutboxEntity)

    @Query("DELETE FROM help_request_outbox WHERE localId = :localId")
    suspend fun deleteOutbox(localId: String)

    @Query("SELECT * FROM help_request_outbox WHERE syncStatus = 'PENDING' ORDER BY createdAtEpochSeconds ASC")
    suspend fun pendingOutbox(): List<HelpRequestOutboxEntity>
}
